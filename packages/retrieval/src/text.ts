// Unicode-safe text matching for keyword retrieval (I18N-06, PIC-04).
// Input is NFC-normalised, split into words with Intl.Segmenter and compared word by word
// with the locale's collator at base strength, so case and accents are ignored the way the
// locale's collation says (letters the locale treats as distinct, such as Bulgarian й, stay
// distinct). No character classes on user text, so every script works the same way.

/** Score of a partial match is scaled by this, so only an exact term reaches 1. */
export const PARTIAL_MATCH_FACTOR = 0.9;

/** NFC words of `text`, in order. Punctuation and whitespace (any script's) are dropped. */
export function tokenize(text: string, locale: string): string[] {
  return createMatcher(locale).tokens(text);
}

export interface Matcher {
  tokens(text: string): string[];
  /**
   * 1 when both have the same words in the same order (by collation). Otherwise
   * PARTIAL_MATCH_FACTOR times the Dice overlap of the words, each word matched once and
   * counted with its weight (`weights.query[i]` for `query[i]`, `weights.term[j]` for
   * `term[j]`; 1 for every word when `weights` is left out).
   */
  score(
    query: readonly string[],
    term: readonly string[],
    weights?: { query: readonly number[]; term: readonly number[] },
  ): number;
  /** True when the locale's collator treats both words as the same at base strength. */
  equal(a: string, b: string): boolean;
}

export function createMatcher(locale: string): Matcher {
  const segmenter = new Intl.Segmenter(locale, { granularity: 'word' });
  const collator = new Intl.Collator(locale, { usage: 'search', sensitivity: 'base' });
  const equal = (a: string, b: string) => collator.compare(a, b) === 0;

  return {
    tokens(text) {
      const words: string[] = [];
      for (const s of segmenter.segment(text.normalize('NFC'))) {
        if (s.isWordLike) words.push(s.segment);
      }
      return words;
    },
    score(query, term, weights) {
      if (query.length === 0 || term.length === 0) return 0;
      if (query.length === term.length && query.every((w, i) => equal(w, term[i] ?? ''))) {
        return 1;
      }
      const q = (i: number) => weights?.query[i] ?? 1;
      const t = (j: number) => weights?.term[j] ?? 1;
      const used = new Array<boolean>(term.length).fill(false);
      let matched = 0;
      let total = 0;
      for (let j = 0; j < term.length; j++) total += t(j);
      query.forEach((word, i) => {
        total += q(i);
        const at = term.findIndex((w, j) => !used[j] && equal(word, w));
        if (at === -1) return;
        used[at] = true;
        matched += q(i) + t(at);
      });
      return (PARTIAL_MATCH_FACTOR * matched) / total;
    },
    equal,
  };
}
