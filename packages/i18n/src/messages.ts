// ICU MessageFormat catalogues (I18N-02), formatted with FormatJS.
// Dutch is the source language: every key exists in nl.json, and other
// languages fall back to Dutch per key until they are translated.
import { createIntl, createIntlCache, type IntlShape } from '@formatjs/intl';
import enFile from '../messages/en.json' with { type: 'json' };
import nlFile from '../messages/nl.json' with { type: 'json' };

export type MessageId = keyof typeof nlFile.messages;
export type Messages = Readonly<Record<MessageId, string>>;

export const REVIEW_STATUSES = ['draft-llm', 'reviewed'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export interface MessageFile {
  readonly _meta: {
    readonly language: string;
    /** Review status per key (I18N-02): LLM drafts stay `draft-llm` until a native speaker signs off. */
    readonly review: Readonly<Partial<Record<MessageId, string>>>;
  };
  readonly messages: Readonly<Partial<Record<MessageId, string>>>;
}

export const SOURCE_LANGUAGE = 'nl';
export const DEFAULT_LOCALE = 'nl-BE';

const sourceMessages: Messages = nlFile.messages;

/** Message files by language subtag. Add a language here when its file lands. */
export const messageFiles: Readonly<Record<string, MessageFile>> = {
  nl: nlFile,
  en: enFile,
};

export const messageIds = Object.keys(sourceMessages) as readonly MessageId[];

/** Messages for a locale tag: its language file over the Dutch source, key by key. */
export function getMessages(localeTag: string): Messages {
  let language: string;
  try {
    language = new Intl.Locale(localeTag).language;
  } catch {
    return sourceMessages;
  }
  const file = messageFiles[language];
  if (!file || language === SOURCE_LANGUAGE) return sourceMessages;
  return { ...sourceMessages, ...file.messages };
}

export type MessageValues = Record<string, string | number | boolean | Date | null | undefined>;

export interface Translator {
  readonly locale: string;
  readonly intl: IntlShape<string>;
  t(id: MessageId, values?: MessageValues): string;
}

const cache = createIntlCache();

/** Framework-free formatter for the api and renderer. The web app uses react-intl with `getMessages`. */
export function createTranslator(localeTag: string): Translator {
  const intl = createIntl(
    {
      locale: localeTag,
      defaultLocale: DEFAULT_LOCALE,
      messages: getMessages(localeTag),
    },
    cache,
  );
  return {
    locale: localeTag,
    intl,
    t: (id, values) => intl.formatMessage({ id }, values),
  };
}
