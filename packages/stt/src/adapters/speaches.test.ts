import { describe, expect, it } from 'vitest';
import { SttConfigError, SttProviderError } from '../errors.js';
import { recordedMultipartFetch } from '../testing/recorded-multipart.js';
import { createSpeachesProvider } from './speaches.js';

// The adapter talks to the dev stack's speaches service over its OpenAI-compatible API. Every
// test injects an in-process fetch; the no-network guard fails anything else.

const AUDIO = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]);
const request = {
  model: 'dev-stt-model',
  audio: AUDIO,
  contentType: 'audio/webm',
  language: 'nl',
};
const verbose = { text: ' Opstaan, plassen. ', language: 'nl', duration: 4.2 };
/** A resolver that answers with fixed addresses, so no test uses real DNS. */
const resolvesTo =
  (...addresses: string[]) =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

describe('speaches adapter', () => {
  it('posts the file, model, account language and verbose JSON to the transcription endpoint', async () => {
    const rec = recordedMultipartFetch({ body: verbose });
    const stt = createSpeachesProvider({ baseUrl: 'http://127.0.0.1:58000/', fetch: rec.fetch });
    await stt.transcribe(request);

    expect(rec.calls).toHaveLength(1);
    const call = rec.calls[0]!;
    expect(call.url).toBe('http://127.0.0.1:58000/v1/audio/transcriptions');
    expect(call.method).toBe('POST');
    expect(call.redirect).toBe('error');
    expect(call.fields).toEqual({
      model: 'dev-stt-model',
      language: 'nl',
      response_format: 'verbose_json',
      temperature: '0',
    });
    expect(call.file?.type).toBe('audio/webm');
    expect(call.file?.bytes).toEqual(AUDIO);
  });

  it('names the uploaded file with the extension of its content type', async () => {
    const cases = [
      ['audio/webm', 'audio.webm'],
      ['audio/ogg', 'audio.ogg'],
      ['audio/mp4', 'audio.m4a'],
      ['audio/mpeg', 'audio.mp3'],
      ['audio/wav', 'audio.wav'],
    ] as const;
    for (const [contentType, name] of cases) {
      const rec = recordedMultipartFetch({ body: verbose });
      const stt = createSpeachesProvider({ baseUrl: 'http://127.0.0.1:58000', fetch: rec.fetch });
      await stt.transcribe({ ...request, contentType });
      expect(rec.calls[0]?.file?.name, contentType).toBe(name);
    }
  });

  it('returns the trimmed text, the requested language and the duration', async () => {
    const rec = recordedMultipartFetch({ body: verbose });
    const stt = createSpeachesProvider({ baseUrl: 'http://127.0.0.1:58000', fetch: rec.fetch });
    expect(await stt.transcribe(request)).toEqual({
      text: 'Opstaan, plassen.',
      language: 'nl',
      detectedLanguage: null,
      durationSeconds: 4.2,
      model: 'dev-stt-model',
    });
    expect(stt.id).toBe('self-hosted');
    expect(stt.region).toBe('eu');
  });

  it('reports a different language from the engine as detected, never as the language', async () => {
    const rec = recordedMultipartFetch({ body: { ...verbose, language: 'french' } });
    const stt = createSpeachesProvider({
      baseUrl: 'http://stt:8000',
      fetch: rec.fetch,
      resolve: resolvesTo('172.18.0.5'),
    });
    const result = await stt.transcribe(request);
    expect(result.language).toBe('nl');
    expect(result.detectedLanguage).toBe('french');
  });

  it('reports a missing or invalid duration as null', async () => {
    const rec = recordedMultipartFetch({ body: { text: 'x', duration: 'long' } });
    const stt = createSpeachesProvider({
      baseUrl: 'http://localhost:58000',
      fetch: rec.fetch,
      resolve: resolvesTo('127.0.0.1', '::1'),
    });
    expect((await stt.transcribe(request)).durationSeconds).toBeNull();
  });

  it('fails with http-error and the status on a non-2xx answer', async () => {
    const rec = recordedMultipartFetch({ status: 500, body: { error: 'echo of the audio' } });
    const stt = createSpeachesProvider({ baseUrl: 'http://127.0.0.1:58000', fetch: rec.fetch });
    const error = await stt.transcribe(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SttProviderError);
    expect(error).toMatchObject({ code: 'http-error', status: 500 });
    expect(String((error as Error).message)).not.toContain('echo');
  });

  it('fails with bad-response on a body that is not JSON or has no text', async () => {
    for (const body of ['not json', { duration: 1 }, { text: 5 }]) {
      const rec = recordedMultipartFetch({ body });
      const stt = createSpeachesProvider({ baseUrl: 'http://127.0.0.1:58000', fetch: rec.fetch });
      await expect(stt.transcribe(request)).rejects.toMatchObject({ code: 'bad-response' });
    }
  });

  it('fails with unavailable when the server cannot be reached', async () => {
    const stt = createSpeachesProvider({
      baseUrl: 'http://127.0.0.1:58000',
      fetch: () => Promise.reject(new TypeError('connect ECONNREFUSED')),
    });
    await expect(stt.transcribe(request)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('fails with timeout when the engine takes longer than the time limit', async () => {
    const hanging: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const stt = createSpeachesProvider({
      baseUrl: 'http://127.0.0.1:58000',
      timeoutMs: 20,
      fetch: hanging,
    });
    await expect(stt.transcribe(request)).rejects.toMatchObject({ code: 'timeout' });
  });

  it('stops when the caller aborts, without calling it a timeout', async () => {
    const hanging: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    const stt = createSpeachesProvider({ baseUrl: 'http://127.0.0.1:58000', fetch: hanging });
    const controller = new AbortController();
    const pending = stt.transcribe(request, { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('refuses a public host not on the self-hosted register row (no audio leaves the EU)', () => {
    expect(() => createSpeachesProvider({ baseUrl: 'https://api.openai.com' })).toThrow(
      SttConfigError,
    );
    expect(() => createSpeachesProvider({ baseUrl: 'not a url' })).toThrow(SttConfigError);
    expect(() => createSpeachesProvider({ baseUrl: 'ftp://127.0.0.1' })).toThrow(SttConfigError);
  });

  it('accepts a public host written on the self-hosted register row', async () => {
    const rec = recordedMultipartFetch({ body: verbose });
    const stt = createSpeachesProvider({
      baseUrl: 'https://stt.example.eu',
      euHosts: ['stt.example.eu'],
      fetch: rec.fetch,
      resolve: resolvesTo('203.0.113.10'),
    });
    expect(stt.region).toBe('eu');
    await stt.transcribe(request);
    expect(rec.calls).toHaveLength(1);
  });

  it.each([
    ['a public address', ['8.8.8.8']],
    ['the cloud metadata address', ['169.254.169.254']],
    ['a mix of private and public addresses', ['10.0.0.5', '8.8.8.8']],
    ['an IPv4-mapped loopback address', ['::ffff:127.0.0.1']],
    ['no address at all', []],
  ])('refuses a local service name that resolves to %s, without sending', async (_what, ips) => {
    let fetched = 0;
    const stt = createSpeachesProvider({
      baseUrl: 'http://stt:8000',
      fetch: async () => {
        fetched++;
        return new Response('{}');
      },
      resolve: resolvesTo(...ips),
    });
    await expect(stt.transcribe(request)).rejects.toMatchObject({ code: 'refused' });
    expect(fetched).toBe(0);
  });

  it('refuses when the name cannot be resolved (fail closed), without sending', async () => {
    let fetched = 0;
    const stt = createSpeachesProvider({
      baseUrl: 'http://localhost:58000',
      fetch: async () => {
        fetched++;
        return new Response('{}');
      },
      resolve: async () => {
        throw new Error('ENOTFOUND');
      },
    });
    await expect(stt.transcribe(request)).rejects.toMatchObject({ code: 'refused' });
    expect(fetched).toBe(0);
  });

  it('checks the name again before every call', async () => {
    const answers = [['10.0.0.5'], ['8.8.8.8']];
    const rec = recordedMultipartFetch({ body: verbose });
    const stt = createSpeachesProvider({
      baseUrl: 'http://stt:8000',
      fetch: rec.fetch,
      resolve: async () => (answers.shift() ?? []).map((address) => ({ address, family: 4 })),
    });
    await stt.transcribe(request);
    await expect(stt.transcribe(request)).rejects.toMatchObject({ code: 'refused' });
    expect(rec.calls).toHaveLength(1);
  });

  it('uses the system resolver by default, which the no-network guard blocks', async () => {
    let fetched = 0;
    const stt = createSpeachesProvider({
      baseUrl: 'http://stt:8000',
      fetch: async () => {
        fetched++;
        return new Response('{}');
      },
    });
    await expect(stt.transcribe(request)).rejects.toMatchObject({ code: 'refused' });
    expect(fetched).toBe(0);
  });

  it('refuses a literal link-local or public IP when the adapter is created', () => {
    for (const baseUrl of ['http://169.254.169.254', 'http://8.8.8.8:8000', 'http://[fe80::1]']) {
      expect(() => createSpeachesProvider({ baseUrl }), baseUrl).toThrow(SttConfigError);
    }
  });

  it('refuses a time limit the timers do not accept', () => {
    expect(() =>
      createSpeachesProvider({ baseUrl: 'http://127.0.0.1:58000', timeoutMs: 0 }),
    ).toThrow(SttConfigError);
  });
});
