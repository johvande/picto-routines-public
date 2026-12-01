// Font coverage against CLDR exemplar characters (PDF-04, I18N-03). Pure
// functions: ./report.ts does the file and package I/O.
import type { FontCandidate, FontId } from './manifest.js';
import { parseExemplarSet } from './unicode-set.js';

/** CLDR `characters` keys checked, in report order. */
export const CHARACTER_CATEGORIES = {
  letters: 'exemplarCharacters',
  auxiliary: 'auxiliary',
  punctuation: 'punctuation',
  numbers: 'numbers',
} as const;
export type CharacterCategory = keyof typeof CHARACTER_CATEGORIES;
export const CATEGORY_ORDER = Object.keys(CHARACTER_CATEGORIES) as CharacterCategory[];

/** Letter categories also need their capitals; CLDR lists lowercase only. */
const CASED_CATEGORIES: ReadonlySet<CharacterCategory> = new Set(['letters', 'auxiliary']);

export type CldrCharacters = Partial<Record<string, unknown>>;

export interface LocaleCharacters {
  readonly language: string;
  readonly script: string;
  /** Required code points per category, sorted. */
  readonly codePoints: Readonly<Record<CharacterCategory, readonly number[]>>;
}

function codePointsOf(elements: Iterable<string>): number[] {
  const set = new Set<number>();
  for (const element of elements) {
    for (const char of element.normalize('NFC')) {
      const cp = char.codePointAt(0);
      if (cp !== undefined) set.add(cp);
    }
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * Every code point a font needs for one language: the CLDR exemplar sets plus
 * capitals. Capitals come from both root and locale case mapping, so Greek
 * keeps accented capitals (root `ά` > `Ά`) that `el` upper-casing drops.
 */
export function localeCharacters(
  language: string,
  script: string,
  characters: CldrCharacters,
): LocaleCharacters {
  const codePoints = {} as Record<CharacterCategory, number[]>;
  for (const category of CATEGORY_ORDER) {
    const pattern = characters[CHARACTER_CATEGORIES[category]];
    if (typeof pattern !== 'string') {
      throw new Error(`CLDR ${language}: ${CHARACTER_CATEGORIES[category]} missing`);
    }
    const elements = parseExemplarSet(pattern);
    const all = CASED_CATEGORIES.has(category)
      ? elements.flatMap((e) => [e, e.toUpperCase(), e.toLocaleUpperCase(language)])
      : elements;
    codePoints[category] = codePointsOf(all);
  }
  return { language, script, codePoints };
}

export interface LocaleCoverage {
  readonly language: string;
  readonly script: string;
  /** Code points no face of the font maps, per category. */
  readonly missing: Readonly<Record<CharacterCategory, readonly number[]>>;
}

export interface FontCoverage {
  readonly font: FontCandidate;
  readonly locales: readonly LocaleCoverage[];
}

/** `hasCodePoint` answers for the whole family: true only if every face maps it. */
export function fontCoverage(
  font: FontCandidate,
  locales: readonly LocaleCharacters[],
  hasCodePoint: (cp: number) => boolean,
): FontCoverage {
  return {
    font,
    locales: locales.map(({ language, script, codePoints }) => {
      const missing = {} as Record<CharacterCategory, number[]>;
      for (const category of CATEGORY_ORDER) {
        missing[category] = codePoints[category].filter((cp) => !hasCodePoint(cp));
      }
      return { language, script, missing };
    }),
  };
}

export function missingCount(locale: LocaleCoverage): number {
  return CATEGORY_ORDER.reduce((sum, category) => sum + locale.missing[category].length, 0);
}

/**
 * Categories that decide "full coverage" in the PDF-04 rule: the alphabet,
 * loanword letters and number characters. Punctuation is checked and reported
 * but does not decide, because no candidate covers every CLDR punctuation mark
 * (Hungarian lists U+27E8, U+27E9 and U+2052). See docs/open-questions.md S15-2.
 */
export const VERDICT_CATEGORIES: readonly CharacterCategory[] = ['letters', 'auxiliary', 'numbers'];

export function missingInVerdict(locale: LocaleCoverage): number {
  return VERDICT_CATEGORIES.reduce((sum, category) => sum + locale.missing[category].length, 0);
}

/** Full coverage: no verdict-category character of any checked locale is missing. */
export function hasFullCoverage(coverage: FontCoverage): boolean {
  return coverage.locales.every((locale) => missingInVerdict(locale) === 0);
}

export interface DefaultFontPick {
  readonly defaultId: FontId;
  readonly fallbackId: FontId;
  readonly reason: string;
}

/**
 * PDF-04: "default to a child-friendly font with full EU Latin plus Greek and
 * Cyrillic, Noto as fallback". Takes the first child-friendly candidate with
 * full coverage. When none has full coverage, the coverage requirement wins
 * and the fallback becomes the default, if it has full coverage itself.
 */
export function pickDefaultFont(
  coverages: readonly FontCoverage[],
  fallbackId: FontId,
): DefaultFontPick {
  const full = coverages.filter(hasFullCoverage);
  const childFriendly = full.find((coverage) => coverage.font.childFriendly);
  if (childFriendly) {
    return {
      defaultId: childFriendly.font.id,
      fallbackId,
      reason: `${childFriendly.font.family} is the first child-friendly candidate with full coverage.`,
    };
  }
  const fallback = full.find((coverage) => coverage.font.id === fallbackId);
  if (fallback) {
    return {
      defaultId: fallbackId,
      fallbackId,
      reason: `No child-friendly candidate has full coverage, so the PDF-04 coverage requirement leaves only the fallback, ${fallback.font.family}.`,
    };
  }
  throw new Error('No candidate font has full coverage; PDF-04 cannot pick a default.');
}

export function formatCodePoint(cp: number): string {
  const hex = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  const char = String.fromCodePoint(cp);
  // Glyphs only for letters and digits; marks, spaces and punctuation stay as
  // code points so the report never depends on how a viewer draws them.
  return /^[\p{L}\p{N}]$/u.test(char) ? `${hex} ${char}` : hex;
}
