// Voice upload route (S-27). Uses the AuthService fake and a pipeline fake; the real pipeline
// runs against this route in packages/stt/src/api-route.integration.test.ts and against the
// dev S3 in pg-s3-audio.test.ts.
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { AUDIO_LIMITS } from '../../../../../packages/stt/src/index.js';
import { buildApp } from '../../app.js';
import { createFakeAuthService, type AuthUser } from '../accounts/index.js';
import {
  AUDIO_MAX_BYTES,
  STT_TRANSCRIPTIONS_PATH,
  registerSttRoutes,
  type SttPipelinePort,
  type SttRoutesOptions,
  type TranscriptionInputPort,
} from './index.js';

const PUBLIC_URL = 'http://localhost:5173';
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
const parent: AuthUser = {
  id: 'parent-a',
  email: 'parent-a@example.org',
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
};
const transcript = {
  text: 'Lukas staat op',
  rawText: 'lucas staat op',
  corrected: true,
  language: 'nl',
  languageHint: null,
  durationSeconds: 2,
};

class FakeTranscriptionError extends Error {
  override name = 'TranscriptionError';
  constructor(
    readonly code: string,
    readonly resetsAt?: Date,
  ) {
    super(`Transcription failed: ${code}`);
  }
}

function setup(
  options: {
    user?: AuthUser | null;
    voice?: (locale: string) => boolean;
    pipeline?: (input: TranscriptionInputPort) => Promise<typeof transcript>;
  } = {},
) {
  const inputs: TranscriptionInputPort[] = [];
  const pipeline: SttPipelinePort = {
    transcribe: async (input) => {
      inputs.push(input);
      return (options.pipeline ?? (async () => transcript))(input);
    },
  };
  const routeOptions: SttRoutesOptions = {
    service: createFakeAuthService(options.user === undefined ? parent : options.user),
    publicUrl: PUBLIC_URL,
    voiceLocale: options.voice ?? ((locale) => locale === 'nl-BE'),
    pipeline,
    vocabulary: async (userId) => ({ nicknames: [`child-of-${userId}`], localWords: [] }),
  };
  const app = Fastify();
  registerSttRoutes(app, routeOptions);
  return { app, inputs };
}

const upload = (
  app: ReturnType<typeof Fastify>,
  options: { headers?: Record<string, string>; payload?: Buffer } = {},
) =>
  app.inject({
    method: 'POST',
    url: STT_TRANSCRIPTIONS_PATH,
    headers: { origin: PUBLIC_URL, 'content-type': 'audio/webm;codecs=opus', ...options.headers },
    payload: options.payload ?? WEBM,
  });

describe('POST /v1/stt/transcriptions', () => {
  it('uses the same size limit as the pipeline', () => {
    expect(AUDIO_MAX_BYTES).toBe(AUDIO_LIMITS.maxBytes);
  });

  it('transcribes the upload for the logged-in parent in the account locale', async () => {
    const { app, inputs } = setup();
    const res = await upload(app);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ transcript });
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatchObject({
      userId: 'parent-a',
      locale: 'nl-BE',
      contentType: 'audio/webm;codecs=opus',
      vocabulary: { nicknames: ['child-of-parent-a'], localWords: [] },
    });
    expect(Buffer.from(inputs[0]!.audio)).toEqual(WEBM);
  });

  it('answers 401 without a login, before reading the audio', async () => {
    const { app, inputs } = setup({ user: null });
    // Over the size limit: reading the body first would answer 413.
    const res = await upload(app, { payload: Buffer.alloc(AUDIO_MAX_BYTES + 1, 0x1a) });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'login-required' });
    expect(inputs).toHaveLength(0);
  });

  it('answers 500 stt-failed for an error code it does not know', async () => {
    const { app } = setup({
      pipeline: () => Promise.reject(new FakeTranscriptionError('constructor')),
    });
    const res = await upload(app);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'stt-failed' });
  });

  it('answers 403 for a foreign or missing Origin', async () => {
    const { app, inputs } = setup();
    for (const origin of ['https://evil.example', '']) {
      const res = await upload(app, { headers: { origin } });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'forbidden-origin' });
    }
    expect(inputs).toHaveLength(0);
  });

  it('answers 409 when the account locale has no voice input', async () => {
    for (const locale of ['fr-BE', '', 'xx']) {
      const { app, inputs } = setup({ user: { ...parent, locale } });
      const res = await upload(app);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: 'voice-not-enabled' });
      expect(inputs).toHaveLength(0);
    }
  });

  it('answers 415 for a body that is not audio', async () => {
    const { app, inputs } = setup();
    for (const type of ['application/json', 'text/plain', 'multipart/form-data; boundary=x']) {
      const res = await upload(app, { headers: { 'content-type': type } });
      expect(res.statusCode, type).toBe(415);
      expect(res.json()).toEqual({ error: 'unsupported-audio-type' });
    }
    expect(inputs).toHaveLength(0);
  });

  it('answers 413 for audio over the size limit', async () => {
    const { app, inputs } = setup();
    const res = await upload(app, { payload: Buffer.alloc(AUDIO_MAX_BYTES + 1, 0x1a) });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ error: 'audio-too-large' });
    expect(inputs).toHaveLength(0);
  });

  it('answers 400 for an empty upload', async () => {
    const { app, inputs } = setup();
    const res = await upload(app, { payload: Buffer.alloc(0) });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'empty-audio' });
    expect(inputs).toHaveLength(0);
  });

  it('maps every pipeline error code to a status and a stable error code', async () => {
    const cases: [string, number, string][] = [
      ['invalid-audio', 415, 'unsupported-audio-type'],
      ['quota-unavailable', 503, 'stt-quota-unavailable'],
      ['storage-failed', 503, 'stt-storage-unavailable'],
      ['stt-failed', 502, 'stt-failed'],
      ['stt-timeout', 504, 'stt-timeout'],
      ['audio-delete-failed', 500, 'audio-delete-failed'],
      ['audio-too-long', 422, 'audio-too-long'],
      ['duration-unknown', 422, 'audio-duration-unknown'],
      ['empty-transcript', 422, 'empty-transcript'],
    ];
    for (const [code, status, error] of cases) {
      const { app } = setup({
        pipeline: () => Promise.reject(new FakeTranscriptionError(code)),
      });
      const res = await upload(app);
      expect(res.statusCode, code).toBe(status);
      expect(res.json()).toEqual({ error });
    }
  });

  it('answers 429 with the reset time when the STT quota is used up (MON-03)', async () => {
    const resetsAt = new Date('2026-11-01T00:00:00Z');
    const { app } = setup({
      pipeline: () => Promise.reject(new FakeTranscriptionError('quota-exceeded', resetsAt)),
    });
    const res = await upload(app);
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({
      error: 'stt-quota-exceeded',
      resetsAt: '2026-11-01T00:00:00.000Z',
    });
  });

  it('answers 500 stt-failed for an unexpected error, without its message', async () => {
    const { app } = setup({ pipeline: () => Promise.reject(new Error('Lukas secret text')) });
    const res = await upload(app);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'stt-failed' });
    expect(res.body).not.toContain('Lukas');
  });

  it('leaves the JSON parsing of other routes alone', async () => {
    const { app } = setup();
    app.post('/echo', async (request) => request.body);
    const res = await app.inject({ method: 'POST', url: '/echo', payload: { a: 1 } });
    expect(res.json()).toEqual({ a: 1 });
  });

  // A real listening server: inject() never destroys the IncomingMessage, so it hid this bug.
  it('does not cancel the engine call on a real server once the audio is read', async () => {
    const { app } = setup({
      pipeline: async (input) => {
        await new Promise((resolve) => setTimeout(resolve, 50));
        return { ...transcript, text: input.signal?.aborted ? 'aborted' : 'kept' };
      },
    });
    // Any async step between reading the audio and the handler lets Node destroy the body.
    app.addHook('preHandler', async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    try {
      const url = await app.listen({ port: 0, host: '127.0.0.1' });
      const res = await fetch(`${url}${STT_TRANSCRIPTIONS_PATH}`, {
        method: 'POST',
        headers: { origin: PUBLIC_URL, 'content-type': 'audio/webm;codecs=opus' },
        body: WEBM,
      });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { transcript: { text: string } }).transcript.text).toBe('kept');
    } finally {
      await app.close();
    }
  });
});

describe('STT in buildApp', () => {
  it('answers 503 stt-unavailable when STT is not wired', async () => {
    const app = buildApp();
    const res = await app.inject({
      method: 'POST',
      url: STT_TRANSCRIPTIONS_PATH,
      headers: { origin: PUBLIC_URL, 'content-type': 'audio/webm' },
      payload: WEBM,
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'stt-unavailable' });
  });

  it('serves the route when STT options are given', async () => {
    const { inputs, ...rest } = setup();
    void rest;
    const app = buildApp({
      stt: {
        service: createFakeAuthService(parent),
        publicUrl: PUBLIC_URL,
        voiceLocale: () => true,
        pipeline: { transcribe: async (input) => (inputs.push(input), transcript) },
        vocabulary: async () => ({ nicknames: [], localWords: [] }),
      },
    });
    const res = await upload(app);
    expect(res.statusCode).toBe(200);
    expect(inputs).toHaveLength(1);
  });
});
