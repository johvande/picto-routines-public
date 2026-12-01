import terms from './label-check-terms.json' with { type: 'json' };

// Light label check (LLM-09, ADR-0019, llm-harness-spec section 8): a rule list, no model
// call, so it is deterministic and adds no latency. A flag asks the parent to confirm the
// label before printing; it never blocks or rewrites. Flags carry a fixed code and the step
// ID only, never the label, so they are safe to log and to store.

export type LabelFlagCode =
  'blank' | 'invisible-character' | 'link-or-email' | 'blocked-term' | 'diagnosis-term';

export interface LabelFlag {
  target: 'title' | 'step';
  /** Set when `target` is `step`. */
  stepId?: string;
  code: LabelFlagCode;
}

/** Whole-word terms per language subtag, `*` for every language. Lower case, NFC. */
export interface LabelTerms {
  blocked: Record<string, string[]>;
  clinical: Record<string, string[]>;
}

export const LABEL_TERMS: LabelTerms = { blocked: terms.blocked, clinical: terms.clinical };

// Cc and Cf cover control, bidi (U+202A to U+202E, U+2066 to U+2069) and zero-width
// characters; Zl and Zp add the line and paragraph separators.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const LINK_OR_EMAIL = /https?:\/\/|www\.|[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+/iu;
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

const language = (locale: string) => locale.split('-')[0] ?? locale;

function termsFor(group: Record<string, string[]>, locale: string): Set<string> {
  return new Set([...(group['*'] ?? []), ...(group[language(locale)] ?? [])]);
}

function codesFor(label: string, locale: string, list: LabelTerms): LabelFlagCode[] {
  const text = label.normalize('NFC');
  if (text.trim() === '') return ['blank'];
  const codes: LabelFlagCode[] = [];
  if (INVISIBLE.test(text)) codes.push('invisible-character');
  if (LINK_OR_EMAIL.test(text)) codes.push('link-or-email');
  const words = new Set(text.toLocaleLowerCase(locale).match(WORD) ?? []);
  const has = (group: Record<string, string[]>) =>
    [...termsFor(group, locale)].some((term) => words.has(term));
  if (has(list.blocked)) codes.push('blocked-term');
  if (has(list.clinical)) codes.push('diagnosis-term');
  return codes;
}

export function checkLabels(
  input: { locale: string; title: string; steps: { id: string; label: string }[] },
  list: LabelTerms = LABEL_TERMS,
): LabelFlag[] {
  const flags: LabelFlag[] = codesFor(input.title, input.locale, list).map((code) => ({
    target: 'title',
    code,
  }));
  for (const step of input.steps) {
    for (const code of codesFor(step.label, input.locale, list)) {
      flags.push({ target: 'step', stepId: step.id, code });
    }
  }
  return flags;
}
