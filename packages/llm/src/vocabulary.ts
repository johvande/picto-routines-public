import { createHash } from 'node:crypto';

// The closed vocabulary for stage 1 (LLM-06, LLM-09): live concept IDs with their canonical
// English label and the label and synonyms per locale, so stage 1 sees the words parents use
// (S12-1). Built from the concept list shape of `evals/concepts/mvp-concepts.json` (PIC-03);
// read structurally, because packages/llm does not depend on packages/symbols.

export interface LocaleTerms {
  label: string;
  synonyms: string[];
}

export interface VocabularyConcept {
  id: string;
  /** Canonical English phrase (the `en` label), used for cross-language matching. */
  label: string;
  /** Label and synonyms per locale tag as in the concept list (`en` included), NFC, trimmed. */
  terms: Readonly<Record<string, LocaleTerms>>;
}

export interface ConceptVocabulary {
  version: string;
  /** SHA-256 over the sorted concepts with label and terms; part of the stage 1 cache key. */
  digest: string;
  /** Sorted by ID (code unit order), so the prompt does not depend on file order. */
  concepts: VocabularyConcept[];
}

/** Messages name concept IDs only, which are fixed vocabulary, never user content. */
export class VocabularyError extends Error {
  override name = 'VocabularyError';
}

const CONCEPT_ID = /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A concept's terms for one locale; own keys only, so `constructor` or `__proto__` give none. */
export function termsFor(concept: VocabularyConcept, locale: string): LocaleTerms | undefined {
  return Object.hasOwn(concept.terms, locale) ? concept.terms[locale] : undefined;
}

function readTerms(id: string, labels: Record<string, unknown>): Record<string, LocaleTerms> {
  const terms: Record<string, LocaleTerms> = {};
  for (const locale of Object.keys(labels).sort(byCodeUnit)) {
    const entry = labels[locale];
    const label = isObject(entry) ? entry['label'] : undefined;
    if (!isObject(entry) || typeof label !== 'string' || label.trim() === '') {
      throw new VocabularyError(`concept ${id} has a locale entry without a label`);
    }
    const raw = entry['synonyms'] ?? [];
    if (!Array.isArray(raw) || !raw.every((s): s is string => typeof s === 'string')) {
      throw new VocabularyError(`concept ${id} has synonyms that are not a list of strings`);
    }
    // defineProperty, so a `__proto__` key from the file stays a plain own key.
    Object.defineProperty(terms, locale, {
      value: {
        label: label.normalize('NFC').trim(),
        synonyms: raw.map((s) => s.normalize('NFC').trim()).filter((s) => s !== ''),
      },
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return terms;
}

export function vocabularyFromConceptList(list: unknown): ConceptVocabulary {
  if (!isObject(list) || !Array.isArray(list['concepts']) || typeof list['version'] !== 'string') {
    throw new VocabularyError('concept list needs a version and a concepts array');
  }
  const seen = new Set<string>();
  const concepts: VocabularyConcept[] = [];
  for (const raw of list['concepts']) {
    if (!isObject(raw) || typeof raw['id'] !== 'string' || !CONCEPT_ID.test(raw['id'])) {
      throw new VocabularyError('concept list has an entry without a valid concept ID');
    }
    const id = raw['id'];
    if (seen.has(id)) throw new VocabularyError(`concept ${id} is listed twice`);
    seen.add(id);
    if (raw['deprecated'] === true) continue;
    const labels = raw['labels'];
    const en = isObject(labels) ? labels['en'] : undefined;
    const label = isObject(en) ? en['label'] : undefined;
    if (!isObject(labels) || typeof label !== 'string' || label.trim() === '') {
      throw new VocabularyError(`concept ${id} has no English label`);
    }
    concepts.push({ id, label: label.normalize('NFC').trim(), terms: readTerms(id, labels) });
  }
  concepts.sort((a, b) => byCodeUnit(a.id, b.id));
  // `terms` keys are inserted in sorted order, so the JSON is the same for any file order.
  const digest = createHash('sha256')
    .update(JSON.stringify(concepts.map((c) => [c.id, c.label, c.terms])))
    .digest('hex');
  return { version: list['version'], digest, concepts };
}

function lowerCase(text: string, locale: string): string {
  try {
    return text.toLocaleLowerCase(locale);
  } catch {
    // A tag the runtime refuses (RangeError): root case mapping instead of failing a parse.
    return text.toLowerCase();
  }
}

/**
 * Comparable form of a step phrase or a concept term: NFC, locale lower case, whitespace runs
 * as one space, leading and trailing punctuation and spaces removed, the Dutch ligature
 * U+0132 / U+0133 as the two letters "ij". Script-neutral (no Latin ranges); inner
 * punctuation such as hyphens and apostrophes stays.
 */
export function normaliseTerm(text: string, locale: string): string {
  return lowerCase(text.normalize('NFC'), locale)
    .normalize('NFC')
    .replace(/\u{133}/gu, 'ij')
    .replace(/\s+/gu, ' ')
    .replace(/^[\p{P}\s]+|[\p{P}\s]+$/gu, '');
}

/** Built term indexes per vocabulary object and locale; a vocabulary is never changed. */
const termIndexes = new WeakMap<
  ConceptVocabulary,
  Map<string, ReadonlyMap<string, string | null>>
>();

/**
 * Normalised label and synonyms of the locale's entries, mapped to their concept ID, or to
 * null when two concepts share the term (ambiguous, never used to pick a concept). Built once
 * per vocabulary and locale, so a parse does not rebuild it.
 */
export function conceptTermIndex(
  vocabulary: ConceptVocabulary,
  locale: string,
): ReadonlyMap<string, string | null> {
  let byLocale = termIndexes.get(vocabulary);
  if (!byLocale) {
    byLocale = new Map();
    termIndexes.set(vocabulary, byLocale);
  }
  const known = byLocale.get(locale);
  if (known) return known;
  const index = buildTermIndex(vocabulary, locale);
  byLocale.set(locale, index);
  return index;
}

function buildTermIndex(
  vocabulary: ConceptVocabulary,
  locale: string,
): ReadonlyMap<string, string | null> {
  const index = new Map<string, string | null>();
  for (const concept of vocabulary.concepts) {
    const terms = termsFor(concept, locale);
    if (!terms) continue;
    for (const term of [terms.label, ...terms.synonyms]) {
      const key = normaliseTerm(term, locale);
      if (key === '') continue;
      const known = index.get(key);
      index.set(key, known === undefined || known === concept.id ? concept.id : null);
    }
  }
  return index;
}

/**
 * Concept lines for parse-steps 1.1.0 and later: `<id> = "<English label>"`, followed by
 * ` | <locale>: "<label>", "<synonym>"` when the concept has terms for the request locale.
 * The English label and the terms are JSON-quoted, so any character stays inside its quotes.
 */
export function localisedConceptList(vocabulary: ConceptVocabulary, locale: string): string {
  return vocabulary.concepts
    .map((c) => {
      const terms = termsFor(c, locale);
      const base = `${c.id} = ${JSON.stringify(c.label)}`;
      if (!terms) return base;
      const words = [terms.label, ...terms.synonyms].map((t) => JSON.stringify(t)).join(', ');
      return `${base} | ${locale}: ${words}`;
    })
    .join('\n');
}
