import { describe, expect, it } from 'vitest';
import { LocaleRegistryError, localeRegistry, parseLocaleRegistry } from './locales.js';

const LATIN_EU_LANGUAGES = [
  'cs', 'da', 'de', 'en', 'es', 'et', 'fi', 'fr', 'ga', 'hr', 'hu',
  'it', 'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'sk', 'sl', 'sv',
]; // prettier-ignore

const validEntry = {
  language: 'nl',
  defaultLocale: 'nl-BE',
  name: 'Dutch',
  script: 'Latn',
  status: 'internal',
  text: false,
  voice: false,
  uiReviewed: false,
};

describe('localeRegistry', () => {
  it('lists the 22 Latin-script EU languages plus Greek and Bulgarian', () => {
    const latin = localeRegistry.locales.filter((e) => e.script === 'Latn');
    expect(latin.map((e) => e.language).sort()).toEqual(LATIN_EU_LANGUAGES);
    expect(localeRegistry.locales).toHaveLength(24);
  });

  it('exposes the status per locale', () => {
    expect(localeRegistry.statusOf('nl')).toBe('internal');
    expect(localeRegistry.statusOf('nl-BE')).toBe('internal');
    expect(localeRegistry.statusOf('nl-NL')).toBe('internal');
    expect(localeRegistry.statusOf('fr-BE')).toBe('disabled');
    expect(localeRegistry.statusOf('el')).toBe('smoke-test-only');
    expect(localeRegistry.statusOf('bg-BG')).toBe('smoke-test-only');
    expect(localeRegistry.statusOf('ja')).toBeUndefined();
    expect(localeRegistry.statusOf('not a locale')).toBeUndefined();
  });

  it('filters by status', () => {
    expect(localeRegistry.withStatus('smoke-test-only').map((e) => e.language)).toEqual([
      'el',
      'bg',
    ]);
    expect(localeRegistry.withStatus('enabled', 'beta')).toEqual([]);
  });

  it('returns the full entry with input flags', () => {
    expect(localeRegistry.get('nl-BE')).toEqual(validEntry);
    expect(localeRegistry.get('bg')?.script).toBe('Cyrl');
  });
});

describe('parseLocaleRegistry', () => {
  const withEntry = (patch: Record<string, unknown>) => ({
    locales: [{ ...validEntry, ...patch }],
  });

  it('accepts a valid registry', () => {
    expect(parseLocaleRegistry(withEntry({})).locales).toHaveLength(1);
  });

  it.each([
    ['a non-object', 42],
    ['a missing locales array', {}],
    ['an unknown status', withEntry({ status: 'live' })],
    ['an unknown script', withEntry({ script: 'Arab' })],
    ['a non-BCP 47 default locale', withEntry({ defaultLocale: 'nl_BE' })],
    ['a non-canonical default locale', withEntry({ defaultLocale: 'nl-be' })],
    ['a default locale of another language', withEntry({ defaultLocale: 'fr-BE' })],
    ['a non-boolean flag', withEntry({ voice: 'no' })],
    ['a duplicate language', { locales: [validEntry, validEntry] }],
  ])('rejects %s', (_label, raw) => {
    expect(() => parseLocaleRegistry(raw)).toThrow(LocaleRegistryError);
  });
});
