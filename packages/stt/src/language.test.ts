import { describe, expect, it } from 'vitest';
import { languageHint, sttLanguage } from './language.js';

describe('sttLanguage (STT-02)', () => {
  it('sends the language subtag of the account locale', () => {
    expect(sttLanguage('nl-BE')).toBe('nl');
    expect(sttLanguage('fr-BE')).toBe('fr');
    expect(sttLanguage('el-GR')).toBe('el');
  });

  it('has no language for an empty or invalid locale', () => {
    expect(sttLanguage('')).toBeUndefined();
    expect(sttLanguage('not a locale')).toBeUndefined();
  });
});

describe('languageHint (STT-02: auto-detect is only a hint)', () => {
  it('suggests the detected language when it differs from the account language', () => {
    expect(languageHint('nl', 'fr')).toBe('fr');
  });

  it('gives no hint when the engine heard the account language or detected nothing', () => {
    expect(languageHint('nl', 'nl')).toBeNull();
    expect(languageHint('nl', null)).toBeNull();
  });

  it('normalises the detected language to a subtag and drops what is not a language', () => {
    expect(languageHint('nl', 'FR')).toBe('fr');
    expect(languageHint('nl', 'dutch')).toBeNull();
    expect(languageHint('nl', '')).toBeNull();
  });
});
