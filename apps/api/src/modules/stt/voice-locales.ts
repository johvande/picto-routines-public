import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Which account locales may use voice input: the `voice` flag of the locale registry in
// config/locales.json (I18N-01, STT-01: a language gets voice only after its WER passes
// QA-03). packages/i18n reads the same file; the compiled API cannot import that TypeScript
// source package (open question S05-11), so this reads only `language` and `voice`.

/** Same depth from src/ and from dist/, so it works with tsx and with the build. */
export const LOCALES_CONFIG_PATH = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  'config',
  'locales.json',
);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function languageOf(locale: string): string | undefined {
  try {
    return new Intl.Locale(locale).language;
  } catch {
    return undefined;
  }
}

/** A check for a locale tag (`nl-BE`) or language (`nl`). Unknown and invalid tags are off. */
export function voiceLocalesFrom(json: unknown): (locale: string) => boolean {
  const fail = (why: string): never => {
    throw new Error(`locales config: ${why}`);
  };
  if (!isObject(json) || !Array.isArray(json['locales'])) return fail('needs a locales array');
  const voice = new Set<string>();
  for (const [index, entry] of json['locales'].entries()) {
    if (!isObject(entry) || typeof entry['language'] !== 'string') {
      return fail(`locales[${index}] needs a language`);
    }
    if (typeof entry['voice'] !== 'boolean')
      return fail(`locales[${index}].voice must be a boolean`);
    if (entry['voice']) voice.add(entry['language']);
  }
  return (locale) => {
    const language = locale === '' ? undefined : languageOf(locale);
    return language !== undefined && voice.has(language);
  };
}

export async function readVoiceLocales(
  path: string = LOCALES_CONFIG_PATH,
): Promise<(locale: string) => boolean> {
  return voiceLocalesFrom(JSON.parse(await readFile(path, 'utf8')) as unknown);
}
