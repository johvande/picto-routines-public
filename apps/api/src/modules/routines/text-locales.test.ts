import { describe, expect, it } from 'vitest';
import { readTextLocales, textLocalesFrom } from './index.js';

const registry = (entries: Record<string, unknown>[]) => ({ locales: entries });

describe('text locales (config/locales.json `text` flag, I18N-01)', () => {
  const textOn = textLocalesFrom(
    registry([
      { language: 'nl', text: true },
      { language: 'fr', text: false },
    ]),
  );

  it.each([
    ['nl-BE', true],
    ['nl', true],
    ['nl-NL', true],
    ['fr-BE', false],
    ['de-BE', false],
    ['', false],
    ['not a tag', false],
  ])('%s is %s', (locale, expected) => {
    expect(textOn(locale)).toBe(expected);
  });

  it.each([
    ['no locales array', {}],
    ['an entry without language', registry([{ text: true }])],
    ['a non-boolean text flag', registry([{ language: 'nl', text: 'yes' }])],
  ])('refuses a registry with %s', (_label, json) => {
    expect(() => textLocalesFrom(json)).toThrow(/locales config/);
  });

  it('reads the repository registry, where no locale has text switched on yet', async () => {
    const check = await readTextLocales();
    expect(check('nl-BE')).toBe(false);
  });
});
