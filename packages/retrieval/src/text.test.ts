import { describe, expect, it } from 'vitest';
import { createMatcher, tokenize } from './text.js';

describe('tokenize', () => {
  it('returns NFC words without punctuation or extra whitespace', () => {
    expect(tokenize('  Tanden-poetsen! nu ', 'nl-BE')).toEqual(['Tanden', 'poetsen', 'nu']);
  });

  it('composes decomposed input (NFD) to NFC', () => {
    expect(tokenize('één', 'nl-BE')).toEqual(['één']);
  });

  it('keeps Greek and Cyrillic words whole', () => {
    expect(tokenize('Βουρτσίζω τα δόντια', 'el')).toEqual(['Βουρτσίζω', 'τα', 'δόντια']);
    expect(tokenize('Мия зъбите си.', 'bg')).toEqual(['Мия', 'зъбите', 'си']);
  });

  it('returns no words for empty or punctuation-only input', () => {
    expect(tokenize('', 'nl-BE')).toEqual([]);
    expect(tokenize(' - ! ', 'nl-BE')).toEqual([]);
  });
});

describe('createMatcher', () => {
  const same = (locale: string, a: string, b: string) => {
    const m = createMatcher(locale);
    return m.score(m.tokens(a), m.tokens(b));
  };

  it('Dutch: case- and accent-insensitive', () => {
    expect(same('nl-BE', 'TANDEN POËTSEN', 'tanden poetsen')).toBe(1);
    expect(same('nl-BE', 'één boterham', 'Een boterham')).toBe(1);
  });

  it('French: accents and case are ignored', () => {
    expect(same('fr-BE', 'GOUTER', 'goûter')).toBe(1);
    expect(same('fr-BE', 'petit dejeuner', 'Petit-déjeuner')).toBe(1);
  });

  it('Maltese: special letters match case-insensitively and without diacritics', () => {
    expect(same('mt', 'ĦASEL TAL-WIĊĊ', 'ħasel tal-wiċċ')).toBe(1);
    expect(same('mt', 'hasel tal-wicc', 'ħasel tal-wiċċ')).toBe(1);
    expect(same('mt', 'zarbun', 'żarbun')).toBe(1);
    expect(same('mt', 'gherf', 'għerf')).toBe(1);
    expect(same('mt', 'gelgul', 'ġelġul')).toBe(1);
    expect(same('mt', 'ĠELĠUL', 'ġelġul')).toBe(1);
  });

  it('German: the locale search convention matches ä with ae, not with a (S08-2)', () => {
    expect(same('de-BE', 'ZÄHNE PUTZEN', 'Zähne putzen')).toBe(1);
    expect(same('de-BE', 'Zaehne putzen', 'Zähne putzen')).toBe(1);
    expect(same('de-BE', 'Zahne', 'Zähne')).toBe(0);
  });

  it('Greek: tonos, case and final sigma are ignored', () => {
    expect(same('el', 'ΔΟΝΤΙΑ', 'δόντια')).toBe(1);
    expect(same('el', 'πλενομαι', 'πλένομαι')).toBe(1);
    expect(same('el', 'ΠΛΈΝΟΜΑΙ', 'πλένομαι')).toBe(1);
  });

  it('Bulgarian: case-insensitive, but й stays a letter of its own', () => {
    expect(same('bg', 'ЗЪБИТЕ', 'зъбите')).toBe(1);
    expect(same('bg', 'чай', 'чаи')).toBe(0);
  });

  it('scores an exact term 1, a partial overlap below 1, and no overlap 0', () => {
    const m = createMatcher('nl-BE');
    const q = m.tokens('tanden poetsen');
    expect(m.score(q, m.tokens('Tanden poetsen'))).toBe(1);
    expect(m.score(q, m.tokens('tanden'))).toBeCloseTo((0.9 * 2) / 3, 6);
    expect(m.score(m.tokens('tanden tanden'), m.tokens('tanden poetsen'))).toBeCloseTo(0.45, 6);
    expect(m.score(q, m.tokens('jas aan'))).toBe(0);
    expect(m.score([], m.tokens('jas aan'))).toBe(0);
  });

  it('word order matters for an exact match only', () => {
    const m = createMatcher('nl-BE');
    expect(m.score(m.tokens('poetsen tanden'), m.tokens('tanden poetsen'))).toBeCloseTo(0.9, 6);
  });
});
