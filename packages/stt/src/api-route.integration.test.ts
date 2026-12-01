// The real STT path through the API upload route (S-27): route, pipeline, speaches adapter on
// an in-process fetch, in-memory private bucket, account vocabulary from the accounts module's
// children store. It also proves that the pipeline fits the route's port by shape. It imports
// the API by relative path because the compiled API cannot import this package (S05-11, like
// S21-8 d); its turbo cache key does not cover apps/api, so run with --force.
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../../apps/api/src/app.js';
import {
  childProfileStore,
  createFakeAuthService,
  memoryAccountsDatabase,
  type AuthUser,
} from '../../../apps/api/src/modules/accounts/index.js';
import {
  STT_TRANSCRIPTIONS_PATH,
  childNicknameVocabulary,
  type SttPipelinePort,
} from '../../../apps/api/src/modules/stt/index.js';
import { createSpeachesProvider } from './adapters/speaches.js';
import { createTranscriptionPipeline, type SttQuota } from './pipeline.js';
import { createFakeCorrector } from './testing/fake-corrector.js';
import { createMemoryAudioStore } from './testing/memory-audio-store.js';
import { recordedMultipartFetch, type SttFixtureReply } from './testing/recorded-multipart.js';

const PUBLIC_URL = 'http://localhost:5173';
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42]);
const parent: AuthUser = {
  id: 'parent-a',
  email: 'parent-a@example.org',
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
};
const quota: SttQuota = {
  consume: async () => ({ allowed: true, remaining: 1, resetsAt: new Date(0) }),
  refund: async () => undefined,
};

async function setup(reply: SttFixtureReply, payload: Buffer = WEBM) {
  const db = memoryAccountsDatabase();
  const children = childProfileStore({ kind: 'memory', db });
  await children.create(parent.id, { nickname: 'Lukas', ageBand: null });
  const rec = recordedMultipartFetch(reply);
  const store = createMemoryAudioStore();
  const corrector = createFakeCorrector((i) =>
    i.vocabulary.nicknames.reduce((t, n) => t.replace(n.toLowerCase(), n), i.text),
  );
  const pipeline: SttPipelinePort = createTranscriptionPipeline({
    provider: createSpeachesProvider({ baseUrl: 'http://127.0.0.1:58000', fetch: rec.fetch }),
    model: 'dev-stt-model',
    store,
    quota,
    corrector,
  });
  const app = buildApp({
    stt: {
      service: createFakeAuthService(parent),
      publicUrl: PUBLIC_URL,
      voiceLocale: (locale) => locale === 'nl-BE',
      pipeline,
      vocabulary: childNicknameVocabulary(children),
    },
  });
  const res = await app.inject({
    method: 'POST',
    url: STT_TRANSCRIPTIONS_PATH,
    headers: { origin: PUBLIC_URL, 'content-type': 'audio/webm;codecs=opus' },
    payload,
  });
  return { res, rec, store, corrector };
}

describe('voice upload through the API route (integration)', () => {
  it('transcribes in the account language, deletes the audio and corrects the nickname', async () => {
    const { res, rec, store, corrector } = await setup({
      body: { text: 'lukas staat op', language: 'nl', duration: 2.5 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      transcript: {
        text: 'Lukas staat op',
        rawText: 'lukas staat op',
        corrected: true,
        language: 'nl',
        languageHint: null,
        durationSeconds: 2.5,
      },
    });
    expect(rec.calls[0]?.fields['language']).toBe('nl');
    expect(rec.calls[0]?.file?.bytes).toEqual(new Uint8Array(WEBM));
    expect(corrector.calls[0]?.vocabulary).toEqual({ nicknames: ['Lukas'], localWords: [] });
    expect(store.puts).toHaveLength(1);
    expect(store.objects.size).toBe(0);
  });

  it('deletes the audio when the STT server answers an error', async () => {
    const { res, store } = await setup({ status: 503, body: 'busy' });
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: 'stt-failed' });
    expect(store.puts).toHaveLength(1);
    expect(store.objects.size).toBe(0);
  });

  it('refuses bytes that are not the claimed audio format, storing nothing', async () => {
    const { res, store, rec } = await setup(
      { body: { text: 'x', language: 'nl', duration: 1 } },
      Buffer.from('{"text":"not audio"}'),
    );
    expect(res.statusCode).toBe(415);
    expect(res.json()).toEqual({ error: 'unsupported-audio-type' });
    expect(store.puts).toHaveLength(0);
    expect(rec.calls).toHaveLength(0);
  });

  it('deletes the audio and refuses a recording over the duration limit', async () => {
    const { res, store } = await setup({ body: { text: 'x', language: 'nl', duration: 121 } });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'audio-too-long' });
    expect(store.objects.size).toBe(0);
  });
});
