import { describe, expect, it } from 'vitest';
import { getMessages, messageFiles } from './messages.js';
import {
  OPT_IN_IDS,
  OPT_IN_MESSAGE_IDS,
  OPT_IN_WORDING_VERSIONS,
  PROVIDER_NAME_MESSAGE_IDS,
  optInWordingLocale,
} from './opt-ins.js';

/** 64-bit FNV-1a, as in consent.test.ts; no Node crypto since this package runs in the browser. */
function fingerprint(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

describe('opt-in wording (PRV-04, PRV-06, S-21)', () => {
  it('has two separate opt-ins with their own wording version', () => {
    expect(OPT_IN_IDS).toEqual(['non-eu-providers', 'model-improvement']);
    expect(OPT_IN_WORDING_VERSIONS).toEqual({
      'non-eu-providers': 'non-eu-providers-draft-1',
      'model-improvement': 'model-improvement-draft-1',
    });
  });

  it.each(Object.entries(messageFiles))(
    '%s has every opt-in message, still marked draft-llm',
    (_language, file) => {
      for (const id of OPT_IN_IDS.flatMap((o) => OPT_IN_MESSAGE_IDS[o])) {
        expect(file?.messages[id], id).toBeTruthy();
        expect(file?._meta.review[id], id).toBe('draft-llm');
      }
    },
  );

  it('the two wordings share no opt-in specific message', () => {
    const specific = (optIn: keyof typeof OPT_IN_MESSAGE_IDS): string[] =>
      OPT_IN_MESSAGE_IDS[optIn].filter((id) => id.startsWith('settings.optIn.'));
    const nonEu = specific('non-eu-providers');
    const improve = specific('model-improvement');
    expect(nonEu.some((id) => improve.includes(id))).toBe(false);
  });

  it.each([
    // Wording of non-eu-providers-draft-1 and model-improvement-draft-1.
    ['nl', 'non-eu-providers', 'c87a3e7a23709d48'],
    ['en', 'non-eu-providers', 'ccd2f9571aded678'],
    ['nl', 'model-improvement', 'd2cda1e786ce6ad9'],
    ['en', 'model-improvement', '112b67130c888ab5'],
  ] as const)(
    '%s %s wording is the text of its version (hash pinned)',
    (language, optIn, pinned) => {
      const file = messageFiles[language];
      const text = OPT_IN_MESSAGE_IDS[optIn].map((id) => `${id}=${file?.messages[id]}`).join('\n');
      expect(
        fingerprint(text),
        `Opt-in wording changed: bump OPT_IN_WORDING_VERSIONS['${optIn}'] here and in the API accounts module, then pin the new hash`,
      ).toBe(pinned);
    },
  );

  it('shows a visible notice that the wording awaits legal review', () => {
    expect(messageFiles.nl?.messages['settings.privacy.draftNotice']).toMatch(
      /juridische controle/,
    );
    expect(messageFiles.en?.messages['settings.privacy.draftNotice']).toMatch(/legal review/);
  });

  it('names the language whose opt-in text the page really shows', () => {
    for (const tag of ['nl-BE', 'en-GB', 'fr-BE']) {
      const shown = getMessages(tag);
      const file = messageFiles[optInWordingLocale(tag)];
      for (const id of OPT_IN_IDS.flatMap((o) => OPT_IN_MESSAGE_IDS[o])) {
        expect(shown[id], `${tag} ${id}`).toBe(file?.messages[id]);
      }
    }
  });

  it('has a display name message for every router provider ID', () => {
    expect(Object.keys(PROVIDER_NAME_MESSAGE_IDS).sort()).toEqual(
      ['anthropic', 'gemini', 'mistral', 'openai', 'openrouter', 'self-hosted', 'xai'].sort(),
    );
    for (const id of Object.values(PROVIDER_NAME_MESSAGE_IDS)) {
      expect(messageFiles.nl?.messages[id], id).toBeTruthy();
      expect(messageFiles.en?.messages[id], id).toBeTruthy();
    }
  });
});
