import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Which account locales may type a routine: the `text` flag of the locale registry in
// config/locales.json (I18N-01, C5: a language is switched on only when its evals pass).
// packages/i18n reads the same file; the compiled API cannot import that TypeScript source
// package (S05-11), so this reads only `language` and `text`, like the STT voice check.

/** Same depth from src/ and from dist/, so it works with tsx and with the build. */
export const TEXT_LOCALES_CONFIG_PATH = join(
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
export function textLocalesFrom(json: unknown): (locale: string) => boolean {
  const fail = (why: string): never => {
    throw new Error(`locales config: ${why}`);
  };
  if (!isObject(json) || !Array.isArray(json['locales'])) return fail('needs a locales array');
  const text = new Set<string>();
  for (const [index, entry] of json['locales'].entries()) {
    if (!isObject(entry) || typeof entry['language'] !== 'string') {
      return fail(`locales[${index}] needs a language`);
    }
    if (typeof entry['text'] !== 'boolean') return fail(`locales[${index}].text must be a boolean`);
    if (entry['text']) text.add(entry['language']);
  }
  return (locale) => {
    const language = locale === '' ? undefined : languageOf(locale);
    return language !== undefined && text.has(language);
  };
}

export async function readTextLocales(
  path: string = TEXT_LOCALES_CONFIG_PATH,
): Promise<(locale: string) => boolean> {
  return textLocalesFrom(JSON.parse(await readFile(path, 'utf8')) as unknown);
}
