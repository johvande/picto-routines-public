// Keyword retrieval (PIC-04, I18N-06): ranked candidates with scores for a label and locale.
// Terms are the symbol keywords of one set version plus the labels and synonyms of the
// concepts each symbol maps to. Matching is NFC plus case- and accent-insensitive through
// the locale's collator (see text.ts). Search is a pure function of the index and the query.
import type { ConceptId, SymbolRef } from '@picto/schema';
import { localeRegistry } from '@picto/i18n';
import type { SymbolRepository } from '@picto/symbols';
import { createMatcher, type Matcher } from './text.js';

/** What the index reads from the symbols module. `SymbolRepository` fits. */
export type KeywordCorpusSource = Pick<SymbolRepository, 'listConcepts' | 'listSymbols'>;

export type SetSymbol = Extract<SymbolRef, { kind: 'set' }>;

/** Same shape as an entry of `match.candidates` in routine.schema.json. */
export interface KeywordCandidate {
  conceptId: ConceptId;
  symbol: SetSymbol;
  /** 0 to 1; 1 only for an exact term. */
  score: number;
}

export interface KeywordQuery {
  label: string;
  /** BCP 47 tag of a language in the locale registry, for example `nl-BE`. */
  locale: string;
}

export interface KeywordIndex {
  /** Throws UnknownLocaleError when the locale is not in the registry. */
  search(query: KeywordQuery, opts?: { limit?: number }): KeywordCandidate[];
}

export const DEFAULT_LIMIT = 10;

export class UnknownLocaleError extends Error {
  override name = 'UnknownLocaleError';
  constructor() {
    // The tag is caller input; keep it out of the message (logs carry IDs only).
    super('Locale is not in the locale registry');
  }
}

interface Entry {
  conceptId: ConceptId;
  symbol: SetSymbol;
  terms: string[];
}

interface PreparedLocale {
  matcher: Matcher;
  /** Each term's words with their weights, computed once per language. */
  entries: { entry: Entry; terms: { words: string[]; weights: number[] }[] }[];
  weight: (word: string) => number;
}

/**
 * Word weights for partial matches: smoothed inverse document frequency over the
 * (symbol, concept) entries of one language, ln((N + 1) / (df + 1)) + 1. A word many entries
 * share ("naar", "de") counts less than the word that names the activity ("chiro"). A word no
 * entry has gets the highest weight. Words are compared with the locale's collator, so no
 * word list or Latin-only rule is involved (C5).
 */
function wordWeights(matcher: Matcher, entries: { terms: string[][] }[]) {
  const vocabulary: { word: string; df: number }[] = [];
  for (const { terms } of entries) {
    const seen = new Set<number>();
    for (const word of terms.flat()) {
      let at = vocabulary.findIndex((v) => matcher.equal(v.word, word));
      if (at === -1) at = vocabulary.push({ word, df: 0 }) - 1;
      seen.add(at);
    }
    for (const at of seen) vocabulary[at]!.df += 1;
  }
  const n = entries.length;
  const idf = (df: number) => Math.log((n + 1) / (df + 1)) + 1;
  // No cache: query words are parent text and must not stay in memory with the index. Search
  // looks each query word up once per call; term words are looked up once in `prepare`.
  return (word: string): number =>
    idf(vocabulary.find((v) => matcher.equal(v.word, word))?.df ?? 0);
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const languageOf = (tag: string) => new Intl.Locale(tag).language;

/**
 * Registry entry for the query locale, or UnknownLocaleError. Matching uses the entry's
 * default locale, so regions, variants and extensions in caller input never reach the
 * collator and the per-locale cache stays bounded by the registry.
 */
export function registryLocale(tag: string): { locale: string; language: string } {
  const entry = localeRegistry.get(tag);
  if (!entry) throw new UnknownLocaleError();
  return { locale: entry.defaultLocale, language: entry.language };
}

/** Builds the keyword index of one set version. Reads the source once. */
export async function buildKeywordIndex(
  source: KeywordCorpusSource,
  set: { setId: string; setVersion: string },
): Promise<KeywordIndex> {
  const [concepts, records] = await Promise.all([
    source.listConcepts(),
    source.listSymbols(set.setId, set.setVersion),
  ]);
  const conceptTerms = new Map<ConceptId, [string, string][]>();
  for (const c of concepts) {
    if (c.deprecated) continue;
    conceptTerms.set(
      c.id,
      Object.entries(c.labels).flatMap(([tag, l]) =>
        [l.label, ...l.synonyms].map((t): [string, string] => [tag, t]),
      ),
    );
  }

  // Terms per language, one entry per (symbol, concept).
  const byLanguage = new Map<string, Entry[]>();
  for (const record of records) {
    const symbol: SetSymbol = {
      kind: 'set',
      setId: record.setId,
      setVersion: record.setVersion,
      symbolId: record.symbolId,
    };
    const keywordTerms = Object.entries(record.keywords).flatMap(([tag, terms]) =>
      (terms ?? []).map((t): [string, string] => [tag, t]),
    );
    for (const conceptId of record.conceptIds) {
      const terms = new Map<string, Set<string>>();
      for (const [tag, term] of [...keywordTerms, ...(conceptTerms.get(conceptId) ?? [])]) {
        const language = languageOf(tag);
        const list = terms.get(language) ?? new Set<string>();
        list.add(term.normalize('NFC'));
        terms.set(language, list);
      }
      for (const [language, list] of terms) {
        const entries = byLanguage.get(language) ?? [];
        entries.push({ conceptId, symbol, terms: [...list] });
        byLanguage.set(language, entries);
      }
    }
  }

  // Words of every term, split once per registry language (keyed by its default locale).
  const prepared = new Map<string, PreparedLocale>();
  const prepare = (locale: string, language: string): PreparedLocale => {
    const cached = prepared.get(locale);
    if (cached) return cached;
    const matcher = createMatcher(locale);
    const tokenised = (byLanguage.get(language) ?? []).map((entry) => ({
      entry,
      terms: entry.terms.map((t) => matcher.tokens(t)),
    }));
    const weight = wordWeights(matcher, tokenised);
    const entries = tokenised.map(({ entry, terms }) => ({
      entry,
      terms: terms.map((words) => ({ words, weights: words.map(weight) })),
    }));
    const result = { matcher, entries, weight };
    prepared.set(locale, result);
    return result;
  };

  return {
    search(query, opts = {}) {
      const limit = opts.limit ?? DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1) {
        throw new RangeError('limit must be a positive integer');
      }
      const { locale, language } = registryLocale(query.locale);
      const { matcher, entries, weight } = prepare(locale, language);
      const words = matcher.tokens(query.label);
      if (words.length === 0) return [];
      const queryWeights = words.map(weight);
      const candidates: KeywordCandidate[] = [];
      for (const { entry, terms } of entries) {
        let best = 0;
        for (const term of terms) {
          best = Math.max(
            best,
            matcher.score(words, term.words, { query: queryWeights, term: term.weights }),
          );
        }
        if (best > 0) {
          candidates.push({
            conceptId: entry.conceptId,
            symbol: { ...entry.symbol },
            score: Math.round(best * 1e6) / 1e6,
          });
        }
      }
      candidates.sort(
        (a, b) =>
          b.score - a.score ||
          byCodeUnit(a.conceptId, b.conceptId) ||
          byCodeUnit(a.symbol.symbolId, b.symbol.symbolId),
      );
      return candidates.slice(0, limit);
    },
  };
}
