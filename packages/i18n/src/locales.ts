// Typed loader for the locale registry in config/locales.json (I18N-01).
// The file is configuration read at startup, so it is validated here once;
// the rest of the code trusts the returned types.
import rawRegistry from '../../../config/locales.json' with { type: 'json' };

export const LOCALE_STATUSES = [
  'disabled',
  'internal',
  'beta',
  'enabled',
  'smoke-test-only',
] as const;
export type LocaleStatus = (typeof LOCALE_STATUSES)[number];

export const LOCALE_SCRIPTS = ['Latn', 'Grek', 'Cyrl'] as const;
export type LocaleScript = (typeof LOCALE_SCRIPTS)[number];

export interface LocaleEntry {
  /** ISO 639-1 language subtag, the key for message files (`messages/<language>.json`). */
  readonly language: string;
  /** BCP 47 tag used when only the language is known, for example `nl-BE`. */
  readonly defaultLocale: string;
  /** English name, for developer tooling only. UI names come from `Intl.DisplayNames`. */
  readonly name: string;
  readonly script: LocaleScript;
  readonly status: LocaleStatus;
  /** Text input switched on. */
  readonly text: boolean;
  /** Voice input switched on (needs the STT eval, QA-03). */
  readonly voice: boolean;
  /** UI strings reviewed by a native speaker (I18N-02). */
  readonly uiReviewed: boolean;
}

export interface LocaleRegistry {
  readonly locales: readonly LocaleEntry[];
  /** Entry for a language subtag or a full locale tag (`nl`, `nl-BE`, `nl-NL`). */
  get(languageOrLocale: string): LocaleEntry | undefined;
  /** Status for a language subtag or full locale tag; `undefined` when not in the registry. */
  statusOf(languageOrLocale: string): LocaleStatus | undefined;
  /** Entries with one of the given statuses, in registry order. */
  withStatus(...statuses: LocaleStatus[]): readonly LocaleEntry[];
}

export class LocaleRegistryError extends Error {
  override name = 'LocaleRegistryError';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function includes<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (list as readonly string[]).includes(value);
}

function languageOf(tag: string): string {
  return new Intl.Locale(tag).language;
}

function parseEntry(value: unknown, index: number): LocaleEntry {
  const where = `locales[${index}]`;
  if (!isRecord(value)) {
    throw new LocaleRegistryError(`${where} must be an object`);
  }
  const { language, defaultLocale, name, script, status, text, voice, uiReviewed } = value;
  if (typeof language !== 'string' || typeof defaultLocale !== 'string') {
    throw new LocaleRegistryError(`${where}: language and defaultLocale must be strings`);
  }
  let canonical: string;
  try {
    [canonical = ''] = Intl.getCanonicalLocales(defaultLocale);
  } catch {
    throw new LocaleRegistryError(`${where}: defaultLocale "${defaultLocale}" is not BCP 47`);
  }
  if (canonical !== defaultLocale) {
    throw new LocaleRegistryError(`${where}: defaultLocale must be canonical ("${canonical}")`);
  }
  if (languageOf(defaultLocale) !== language) {
    throw new LocaleRegistryError(`${where}: defaultLocale does not match language "${language}"`);
  }
  if (typeof name !== 'string') {
    throw new LocaleRegistryError(`${where}: name must be a string`);
  }
  if (!includes(LOCALE_SCRIPTS, script)) {
    throw new LocaleRegistryError(`${where}: unknown script ${String(script)}`);
  }
  if (!includes(LOCALE_STATUSES, status)) {
    throw new LocaleRegistryError(`${where}: unknown status ${String(status)}`);
  }
  if (typeof text !== 'boolean' || typeof voice !== 'boolean' || typeof uiReviewed !== 'boolean') {
    throw new LocaleRegistryError(`${where}: text, voice and uiReviewed must be booleans`);
  }
  return { language, defaultLocale, name, script, status, text, voice, uiReviewed };
}

/** Validates raw registry JSON and returns a typed, frozen registry. */
export function parseLocaleRegistry(raw: unknown): LocaleRegistry {
  if (!isRecord(raw) || !Array.isArray(raw.locales)) {
    throw new LocaleRegistryError('registry must be an object with a "locales" array');
  }
  const locales = Object.freeze(raw.locales.map(parseEntry).map((e) => Object.freeze(e)));
  const byLanguage = new Map<string, LocaleEntry>();
  for (const entry of locales) {
    if (byLanguage.has(entry.language)) {
      throw new LocaleRegistryError(`duplicate language "${entry.language}"`);
    }
    byLanguage.set(entry.language, entry);
  }

  const get = (languageOrLocale: string): LocaleEntry | undefined => {
    try {
      return byLanguage.get(languageOf(languageOrLocale));
    } catch {
      return undefined;
    }
  };

  return {
    locales,
    get,
    statusOf: (languageOrLocale) => get(languageOrLocale)?.status,
    withStatus: (...statuses) => locales.filter((e) => statuses.includes(e.status)),
  };
}

/** The registry from `config/locales.json`. */
export const localeRegistry: LocaleRegistry = parseLocaleRegistry(rawRegistry);
