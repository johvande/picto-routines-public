import { IntlMessageFormat } from 'intl-messageformat';
import { describe, expect, it } from 'vitest';
import { localeRegistry } from './locales.js';
import {
  REVIEW_STATUSES,
  createTranslator,
  getMessages,
  messageFiles,
  messageIds,
  type MessageFile,
} from './messages.js';

const files = Object.entries(messageFiles) as [string, MessageFile][];

describe('message files', () => {
  it('ship Dutch and English', () => {
    expect(Object.keys(messageFiles).sort()).toEqual(['en', 'nl']);
  });

  it.each(files)('%s is a registry language and names itself in _meta', (language, file) => {
    expect(localeRegistry.get(language)).toBeDefined();
    expect(file._meta.language).toBe(language);
  });

  it.each(files)('%s has every key of the Dutch source and nothing else', (_language, file) => {
    expect(Object.keys(file.messages).sort()).toEqual([...messageIds].sort());
  });

  it.each(files)('%s has a review status for every key', (_language, file) => {
    expect(Object.keys(file._meta.review).sort()).toEqual(Object.keys(file.messages).sort());
    for (const status of Object.values(file._meta.review)) {
      expect(REVIEW_STATUSES).toContain(status);
    }
  });

  it.each(files)('%s messages are valid ICU MessageFormat', (language, file) => {
    for (const message of Object.values(file.messages)) {
      expect(() => new IntlMessageFormat(message, language)).not.toThrow();
    }
  });

  it('keys are semantic dotted identifiers, not sentences', () => {
    for (const id of messageIds) {
      expect(id).toMatch(/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/);
    }
  });
});

describe('getMessages', () => {
  it('resolves regional variants to the language file', () => {
    expect(getMessages('nl-NL')).toEqual(getMessages('nl-BE'));
    expect(getMessages('en-US')['app.title']).toBe(messageFiles.en?.messages['app.title']);
  });

  it('falls back to Dutch for a language without a file or an invalid tag', () => {
    expect(getMessages('fr-BE')).toEqual(getMessages('nl-BE'));
    expect(getMessages('not a locale')).toEqual(getMessages('nl-BE'));
  });
});

describe('createTranslator', () => {
  it('formats ICU plurals per locale', () => {
    const nl = createTranslator('nl-BE');
    expect(nl.t('routine.stepCount', { count: 1 })).toBe('1 stap');
    expect(nl.t('routine.stepCount', { count: 7 })).toBe('7 stappen');

    const en = createTranslator('en-IE');
    expect(en.t('routine.stepCount', { count: 1 })).toBe('1 step');
    expect(en.t('routine.stepCount', { count: 0 })).toBe('0 steps');
  });
});
