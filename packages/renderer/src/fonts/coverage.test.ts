import { describe, expect, it } from 'vitest';
import {
  fontCoverage,
  formatCodePoint,
  hasFullCoverage,
  localeCharacters,
  pickDefaultFont,
  type CldrCharacters,
} from './coverage.js';
import { fontCandidate, type FontId } from './manifest.js';

const cp = (text: string) => [...text].map((char) => char.codePointAt(0) ?? -1);

function cldr(letters: string, extra: Partial<Record<string, string>> = {}): CldrCharacters {
  return {
    exemplarCharacters: letters,
    auxiliary: '[]',
    punctuation: '[]',
    numbers: '[]',
    ...extra,
  };
}

describe('localeCharacters', () => {
  it('adds capitals for letters and auxiliary, not for punctuation', () => {
    const chars = localeCharacters(
      'nl',
      'Latn',
      cldr('[a {ij}]', { auxiliary: '[ç]', punctuation: '[ß]' }),
    );
    expect(chars.codePoints.letters).toEqual(cp('AIJaij').sort((a, b) => a - b));
    expect(chars.codePoints.auxiliary).toEqual(cp('Çç'));
    expect(chars.codePoints.punctuation).toEqual(cp('ß'));
  });

  it('keeps Greek accented capitals that el upper-casing drops', () => {
    expect('ά'.toLocaleUpperCase('el')).toBe('Α');
    const chars = localeCharacters('el', 'Grek', cldr('[αά]'));
    expect(chars.codePoints.letters).toEqual(cp('ΆΑάα').sort((a, b) => a - b));
  });

  it('needs every code point of a string, including combining marks', () => {
    const chars = localeCharacters('nl', 'Latn', cldr('[{íj́}]'));
    expect(chars.codePoints.letters).toContain(0x0301);
  });

  it('fails loudly when a CLDR category is missing', () => {
    expect(() => localeCharacters('xx', 'Latn', { exemplarCharacters: '[a]' })).toThrow(
      /auxiliary missing/,
    );
  });
});

describe('pickDefaultFont (PDF-04 rule)', () => {
  const locales = [
    localeCharacters('nl', 'Latn', cldr('[a]', { punctuation: '[⁒]' })),
    localeCharacters('el', 'Grek', cldr('[α]')),
  ];
  const latinOnly = (c: number) => c < 0x0370;
  const everything = () => true;
  const allButPunctuation = (c: number) => c !== 0x2052;
  const coverage = (id: FontId, has: (c: number) => boolean) =>
    fontCoverage(fontCandidate(id), locales, has);

  it('takes the first child-friendly candidate with full coverage', () => {
    const pick = pickDefaultFont(
      [
        coverage('andika', everything),
        coverage('atkinson-hyperlegible', everything),
        coverage('noto-sans', everything),
      ],
      'noto-sans',
    );
    expect(pick.defaultId).toBe('andika');
    expect(pick.fallbackId).toBe('noto-sans');
  });

  it('skips a child-friendly font that lacks Greek', () => {
    const pick = pickDefaultFont(
      [coverage('andika', latinOnly), coverage('atkinson-hyperlegible', everything)],
      'noto-sans',
    );
    expect(pick.defaultId).toBe('atkinson-hyperlegible');
  });

  it('falls back to Noto when no child-friendly font has full coverage', () => {
    const pick = pickDefaultFont(
      [coverage('andika', latinOnly), coverage('noto-sans', allButPunctuation)],
      'noto-sans',
    );
    expect(pick.defaultId).toBe('noto-sans');
    expect(pick.reason).toMatch(/No child-friendly candidate/);
  });

  it('does not let missing punctuation decide the verdict', () => {
    expect(hasFullCoverage(coverage('noto-sans', allButPunctuation))).toBe(true);
    expect(hasFullCoverage(coverage('noto-sans', latinOnly))).toBe(false);
  });

  it('refuses to pick when nothing has full coverage', () => {
    expect(() => pickDefaultFont([coverage('noto-sans', latinOnly)], 'noto-sans')).toThrow();
  });
});

describe('formatCodePoint', () => {
  it('shows glyphs for letters only', () => {
    expect(formatCodePoint(0x0386)).toBe('U+0386 Ά');
    expect(formatCodePoint(0x0301)).toBe('U+0301');
    expect(formatCodePoint(0x2011)).toBe('U+2011');
  });
});
