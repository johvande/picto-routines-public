import { describe, expect, it } from 'vitest';
import {
  CHILD_CONSENT_LOCALES,
  CHILD_CONSENT_MESSAGE_IDS,
  CHILD_CONSENT_WORDING_VERSION,
  consentWordingLocale,
} from './consent.js';
import { getMessages, messageFiles } from './messages.js';

describe('consentWordingLocale (language of the consent wording shown)', () => {
  it.each([
    ['nl-BE', 'nl'],
    ['nl', 'nl'],
    ['en', 'en'],
    ['en-GB', 'en'],
    // No French file yet: the page falls back to the Dutch wording, so the record says nl.
    ['fr-BE', 'nl'],
    ['not a locale', 'nl'],
  ])('%s shows the %s wording', (tag, expected) => {
    expect(consentWordingLocale(tag)).toBe(expected);
  });

  it('names the language whose consent text the page really shows', () => {
    for (const tag of ['nl-BE', 'en-GB', 'fr-BE', 'de-BE']) {
      const shown = getMessages(tag);
      const file = messageFiles[consentWordingLocale(tag)];
      for (const id of CHILD_CONSENT_MESSAGE_IDS)
        expect(shown[id], `${tag} ${id}`).toBe(file?.messages[id]);
    }
  });

  it('lists the languages the API accepts', () => {
    expect(CHILD_CONSENT_LOCALES).toEqual(['nl', 'en']);
  });
});

/**
 * 64-bit FNV-1a over the UTF-16 code units, as hex. Detects accidental wording changes; this
 * package also runs in the browser, so the test uses no Node crypto.
 */
function fingerprint(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

describe('child consent wording (PRV-02, S-20)', () => {
  it('has a version that the API checks and stores', () => {
    expect(CHILD_CONSENT_WORDING_VERSION).toBe('child-consent-draft-1');
  });

  it.each(Object.entries(messageFiles))(
    '%s has every consent message, still marked draft-llm',
    (_language, file) => {
      for (const id of CHILD_CONSENT_MESSAGE_IDS) {
        expect(file?.messages[id], id).toBeTruthy();
        // Placeholder until the legal review: never "reviewed" under this version.
        expect(file?._meta.review[id], id).toBe('draft-llm');
      }
    },
  );

  it.each([
    // Wording of child-consent-draft-1.
    ['nl', 'd6d22f7ed9ced0a5'],
    ['en', '8ef90195bda141b7'],
  ])('%s wording is the text of this version (hash pinned)', (language, pinned) => {
    const file = messageFiles[language as keyof typeof messageFiles];
    const text = CHILD_CONSENT_MESSAGE_IDS.map((id) => `${id}=${file?.messages[id]}`).join('\n');
    const hash = fingerprint(text);
    expect(
      hash,
      'Consent wording changed: bump CHILD_CONSENT_WORDING_VERSION here and in the API accounts module, then pin the new hash',
    ).toBe(pinned);
  });

  it('shows a visible notice that the wording awaits legal review', () => {
    expect(messageFiles.nl?.messages['children.consent.draftNotice']).toMatch(
      /juridische controle/,
    );
    expect(messageFiles.en?.messages['children.consent.draftNotice']).toMatch(/legal review/);
  });
});
