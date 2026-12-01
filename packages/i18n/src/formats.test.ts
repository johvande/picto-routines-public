import { describe, expect, it } from 'vitest';
import { cldrLocaleFormats, localeDefaultPaper, resolveLocaleFormats } from './formats.js';

describe('cldrLocaleFormats', () => {
  it('nl-BE: 24-hour clock, Monday start, A4', () => {
    expect(cldrLocaleFormats('nl-BE')).toEqual({
      timeFormat: '24h',
      weekStart: 'mon',
      paperSize: 'A4',
    });
  });

  it('fr-BE: 24-hour clock, Monday start, A4', () => {
    expect(cldrLocaleFormats('fr-BE')).toEqual({
      timeFormat: '24h',
      weekStart: 'mon',
      paperSize: 'A4',
    });
  });

  it('en-US: 12-hour clock, Sunday start, Letter', () => {
    expect(cldrLocaleFormats('en-US')).toEqual({
      timeFormat: '12h',
      weekStart: 'sun',
      paperSize: 'Letter',
    });
  });

  it('uses the CLDR likely region when the tag has no region', () => {
    expect(cldrLocaleFormats('en')).toEqual(cldrLocaleFormats('en-US'));
    expect(cldrLocaleFormats('nl')).toEqual(cldrLocaleFormats('nl-NL'));
  });

  it('uses language-specific time data where CLDR has it (fr-CA)', () => {
    expect(cldrLocaleFormats('fr-CA').timeFormat).toBe('24h');
    expect(cldrLocaleFormats('en-CA').timeFormat).toBe('12h');
  });

  it('rejects an invalid tag', () => {
    expect(() => cldrLocaleFormats('not a locale')).toThrow(RangeError);
  });
});

describe('resolveLocaleFormats', () => {
  it('returns CLDR defaults without overrides', () => {
    expect(resolveLocaleFormats('nl-BE')).toEqual(cldrLocaleFormats('nl-BE'));
  });

  it('applies each override on its own', () => {
    expect(resolveLocaleFormats('nl-BE', { paperSize: 'Letter' })).toEqual({
      timeFormat: '24h',
      weekStart: 'mon',
      paperSize: 'Letter',
    });
    expect(resolveLocaleFormats('en-US', { timeFormat: '24h', weekStart: 'mon' })).toEqual({
      timeFormat: '24h',
      weekStart: 'mon',
      paperSize: 'Letter',
    });
  });
});

describe('localeDefaultPaper (S-24)', () => {
  it.each([
    ['nl-BE', 'A4'],
    ['fr-BE', 'A4'],
    ['en-US', 'Letter'],
    ['en-CA', 'Letter'],
    ['nl', 'A4'],
  ] as const)('%s prints on %s portrait', (locale, size) => {
    expect(localeDefaultPaper(locale)).toEqual({ size, orientation: 'portrait' });
  });

  it('takes the parent override over the locale', () => {
    expect(localeDefaultPaper('nl-BE', { paperSize: 'Letter' })).toEqual({
      size: 'Letter',
      orientation: 'portrait',
    });
  });
});
