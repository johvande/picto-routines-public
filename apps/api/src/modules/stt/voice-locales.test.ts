import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { LOCALES_CONFIG_PATH, readVoiceLocales, voiceLocalesFrom } from './voice-locales.js';

const registry = {
  locales: [
    { language: 'nl', voice: true },
    { language: 'fr', voice: false },
  ],
};

describe('voice locales (config/locales.json)', () => {
  it('allows voice only for languages with voice: true', () => {
    const voice = voiceLocalesFrom(registry);
    expect(voice('nl-BE')).toBe(true);
    expect(voice('nl')).toBe(true);
    expect(voice('fr-BE')).toBe(false);
    expect(voice('de-DE')).toBe(false);
  });

  it('refuses empty and invalid locales', () => {
    const voice = voiceLocalesFrom(registry);
    expect(voice('')).toBe(false);
    expect(voice('not a locale')).toBe(false);
  });

  it('fails at start on a broken registry', () => {
    expect(() => voiceLocalesFrom({})).toThrow(/locales config/);
    expect(() => voiceLocalesFrom({ locales: [{ language: 'nl', voice: 'yes' }] })).toThrow(
      /locales config/,
    );
  });

  it('reads the real registry, where no language has voice yet (QA-03)', async () => {
    const raw = JSON.parse(await readFile(LOCALES_CONFIG_PATH, 'utf8')) as {
      locales: { language: string; voice: boolean }[];
    };
    const voice = await readVoiceLocales();
    for (const entry of raw.locales) expect(voice(entry.language)).toBe(entry.voice);
  });
});
