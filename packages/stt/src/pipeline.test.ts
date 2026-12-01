import { describe, expect, it } from 'vitest';
import { STT_LOG_KEYS, type SttLogRecord } from './logging.js';
import { createTranscriptionPipeline, TranscriptionError, type SttQuota } from './pipeline.js';
import { createFakeCorrector } from './testing/fake-corrector.js';
import { createFakeSttProvider, type FakeSttStep } from './testing/fake-provider.js';
import { createMemoryAudioStore, type MemoryAudioStore } from './testing/memory-audio-store.js';

// STT-03 (ADR-0022): audio is uploaded, transcribed, then deleted, also on every failure.
// Every failure test asserts that the store holds no object afterwards.

const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42]);
const vocabulary = { nicknames: ['Lukas'], localWords: [] };
const input = {
  userId: 'user-1',
  locale: 'nl-BE',
  audio: WEBM,
  contentType: 'audio/webm;codecs=opus',
  vocabulary,
};

const noRefund = async () => undefined;
const allowAll: SttQuota = {
  consume: async () => ({ allowed: true, remaining: 9, resetsAt: new Date(86_400_000) }),
  refund: noRefund,
};
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function setup(
  options: {
    step?: FakeSttStep;
    store?: MemoryAudioStore;
    quota?: SttQuota;
    corrector?: Parameters<typeof createTranscriptionPipeline>[0]['corrector'];
  } = {},
) {
  const provider = createFakeSttProvider(options.step ?? { result: {} });
  const store = options.store ?? createMemoryAudioStore();
  const logs: SttLogRecord[] = [];
  const pipeline = createTranscriptionPipeline({
    provider,
    model: 'dev-stt-model',
    store,
    quota: options.quota ?? allowAll,
    corrector: options.corrector,
    log: { log: (r) => logs.push(r) },
    timeoutMs: 50,
  });
  return { provider, store, logs, pipeline };
}

const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => 'no error',
    (e: unknown) => (e instanceof TranscriptionError ? e.code : `other: ${String(e)}`),
  );

describe('transcription pipeline', () => {
  it('stores the audio, transcribes it in the account language and deletes it', async () => {
    const { provider, store, pipeline } = setup();
    const transcript = await pipeline.transcribe(input);
    expect(transcript).toEqual({
      text: 'opstaan, plassen, aankleden',
      rawText: 'opstaan, plassen, aankleden',
      corrected: false,
      language: 'nl',
      languageHint: null,
      durationSeconds: 3,
    });
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]).toMatchObject({
      language: 'nl',
      model: 'dev-stt-model',
      contentType: 'audio/webm',
    });
    expect(store.puts).toHaveLength(1);
    expect(store.puts[0]?.key).toMatch(/^stt-audio\/[0-9a-f-]{36}$/);
    expect(store.objects.size).toBe(0);
    expect(store.deletes).toEqual([store.puts[0]?.key]);
  });

  it('deletes the audio before the transcript is corrected', async () => {
    let objectsWhenCorrecting = -1;
    const store = createMemoryAudioStore();
    const corrector = createFakeCorrector((i) => {
      objectsWhenCorrecting = store.objects.size;
      return i.text.replace('lucas', 'Lukas');
    });
    const { pipeline } = setup({
      store,
      corrector,
      step: { result: { text: 'lucas staat op' } },
    });
    const transcript = await pipeline.transcribe(input);
    expect(objectsWhenCorrecting).toBe(0);
    expect(transcript).toMatchObject({
      text: 'Lukas staat op',
      rawText: 'lucas staat op',
      corrected: true,
    });
    expect(corrector.calls[0]).toEqual({ text: 'lucas staat op', language: 'nl', vocabulary });
  });

  it('passes a different detected language as a hint and keeps the account language', async () => {
    const { pipeline, provider } = setup({ step: { result: { detectedLanguage: 'fr' } } });
    const transcript = await pipeline.transcribe(input);
    expect(provider.calls[0]?.language).toBe('nl');
    expect(transcript).toMatchObject({ language: 'nl', languageHint: 'fr' });
  });

  it('deletes the audio when the engine fails', async () => {
    const { pipeline, store } = setup({ step: { error: 'http-error' } });
    expect(await codeOf(pipeline.transcribe(input))).toBe('stt-failed');
    expect(store.puts).toHaveLength(1);
    expect(store.objects.size).toBe(0);
  });

  it('deletes the audio when the engine times out', async () => {
    const { pipeline, store } = setup({ step: { hang: true } });
    expect(await codeOf(pipeline.transcribe(input))).toBe('stt-timeout');
    expect(store.objects.size).toBe(0);
  });

  it('deletes the audio when the caller goes away', async () => {
    const { pipeline, store } = setup({ step: { hang: true } });
    const controller = new AbortController();
    const pending = codeOf(pipeline.transcribe({ ...input, signal: controller.signal }));
    controller.abort();
    expect(await pending).toBe('stt-failed');
    expect(store.objects.size).toBe(0);
  });

  it('refuses audio longer than the limit, after deleting it', async () => {
    const { pipeline, store } = setup({ step: { result: { durationSeconds: 120.5 } } });
    expect(await codeOf(pipeline.transcribe(input))).toBe('audio-too-long');
    expect(store.objects.size).toBe(0);
  });

  it('refuses a transcript without a reported duration (fail closed)', async () => {
    const { pipeline, store } = setup({ step: { result: { durationSeconds: null } } });
    expect(await codeOf(pipeline.transcribe(input))).toBe('duration-unknown');
    expect(store.objects.size).toBe(0);
  });

  it('answers empty-transcript when nothing was heard, after deleting the audio', async () => {
    const { pipeline, store } = setup({ step: { result: { text: '' } } });
    expect(await codeOf(pipeline.transcribe(input))).toBe('empty-transcript');
    expect(store.objects.size).toBe(0);
  });

  it('stores nothing and calls no engine when the quota is used up', async () => {
    const resetsAt = new Date(86_400_000);
    const quota: SttQuota = {
      consume: async () => ({ allowed: false, remaining: 0, resetsAt }),
      refund: noRefund,
    };
    const { pipeline, store, provider } = setup({ quota });
    const error = await pipeline.transcribe(input).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'quota-exceeded', resetsAt });
    expect(store.puts).toHaveLength(0);
    expect(provider.calls).toHaveLength(0);
  });

  it('fails closed when the quota cannot be read', async () => {
    const quota: SttQuota = {
      consume: async () => {
        throw new Error('database down');
      },
      refund: noRefund,
    };
    const { pipeline, store, provider } = setup({ quota });
    expect(await codeOf(pipeline.transcribe(input))).toBe('quota-unavailable');
    expect(store.puts).toHaveLength(0);
    expect(provider.calls).toHaveLength(0);
  });

  it('counts one STT unit per transcription for the user', async () => {
    const consumed: [string, string][] = [];
    const quota: SttQuota = {
      consume: async (userId, kind) => {
        consumed.push([userId, kind]);
        return { allowed: true, remaining: 1, resetsAt: new Date(0) };
      },
      refund: noRefund,
    };
    await setup({ quota }).pipeline.transcribe(input);
    expect(consumed).toEqual([['user-1', 'stt']]);
  });

  it('refunds the unit and still deletes when storing fails, without calling the engine', async () => {
    const refunds: string[] = [];
    const quota: SttQuota = {
      ...allowAll,
      refund: async (userId, kind) => {
        refunds.push(`${userId}:${kind}`);
      },
    };
    const store = createMemoryAudioStore({ failPut: 'after-write' });
    const { pipeline, provider } = setup({ store, quota });
    expect(await codeOf(pipeline.transcribe(input))).toBe('storage-failed');
    expect(provider.calls).toHaveLength(0);
    expect(store.objects.size).toBe(0);
    expect(refunds).toEqual(['user-1:stt']);
  });

  it('retries a failed delete once', async () => {
    const store = createMemoryAudioStore({ failDeletes: 1 });
    const { pipeline, logs } = setup({ store });
    await pipeline.transcribe(input);
    expect(store.objects.size).toBe(0);
    expect(logs).toContainEqual({ event: 'stt.audio.delete', outcome: 'retried' });
  });

  it('refuses to return a transcript when the audio cannot be deleted', async () => {
    const store = createMemoryAudioStore({ failDeletes: 2 });
    const { pipeline, logs } = setup({ store });
    expect(await codeOf(pipeline.transcribe(input))).toBe('audio-delete-failed');
    expect(logs).toContainEqual({ event: 'stt.audio.delete', outcome: 'failed' });
  });

  it('counts a delete that hangs as failed, retries it, and refuses the transcript', async () => {
    const store = createMemoryAudioStore({ hangDeletes: 2 });
    const pipeline = createTranscriptionPipeline({
      provider: createFakeSttProvider({ result: {} }),
      model: 'm',
      store,
      quota: allowAll,
      storeTimeoutMs: 20,
    });
    expect(await codeOf(pipeline.transcribe(input))).toBe('audio-delete-failed');
  });

  it('retries a delete that hung once and then answers with the transcript', async () => {
    const store = createMemoryAudioStore({ hangDeletes: 1 });
    const pipeline = createTranscriptionPipeline({
      provider: createFakeSttProvider({ result: {} }),
      model: 'm',
      store,
      quota: allowAll,
      storeTimeoutMs: 20,
    });
    await pipeline.transcribe(input);
    expect(store.objects.size).toBe(0);
  });

  it('answers storage-failed when the put hangs, and still deletes', async () => {
    const store = createMemoryAudioStore({ hangPut: true });
    const { provider } = setup();
    const pipeline = createTranscriptionPipeline({
      provider,
      model: 'm',
      store,
      quota: allowAll,
      storeTimeoutMs: 20,
    });
    expect(await codeOf(pipeline.transcribe(input))).toBe('storage-failed');
    expect(provider.calls).toHaveLength(0);
    expect(store.deletes).toHaveLength(1);
  });

  it('waits for a put that lands after the time limit, then deletes it (no orphan)', async () => {
    // The put ignores the abort, writes the object and answers 10 ms after the limit.
    const store = createMemoryAudioStore({ slowPutMs: 30 });
    const logs: SttLogRecord[] = [];
    const refunds: string[] = [];
    const provider = createFakeSttProvider({ result: {} });
    const pipeline = createTranscriptionPipeline({
      provider,
      model: 'm',
      store,
      quota: { ...allowAll, refund: async (userId) => void refunds.push(userId) },
      log: { log: (r) => logs.push(r) },
      storeTimeoutMs: 20,
    });
    expect(await codeOf(pipeline.transcribe(input))).toBe('storage-failed');
    expect(provider.calls).toHaveLength(0);
    expect(refunds).toEqual(['user-1']);
    expect(store.deletes).toHaveLength(1);
    expect(logs).toContainEqual({ event: 'stt.audio.delete', outcome: 'deleted' });
    await wait(50);
    expect(store.objects.size).toBe(0);
  });

  it('answers audio-delete-failed for a put that never settles, and deletes once it lands', async () => {
    const store = createMemoryAudioStore({ slowPutMs: 120 });
    const logs: SttLogRecord[] = [];
    const pipeline = createTranscriptionPipeline({
      provider: createFakeSttProvider({ result: {} }),
      model: 'm',
      store,
      quota: allowAll,
      log: { log: (r) => logs.push(r) },
      storeTimeoutMs: 20,
    });
    expect(await codeOf(pipeline.transcribe(input))).toBe('audio-delete-failed');
    expect(logs).toEqual([{ event: 'stt.audio.delete', outcome: 'failed' }]);
    expect(store.deletes).toHaveLength(0);
    await wait(200);
    expect(store.objects.size).toBe(0);
    expect(logs).toContainEqual({ event: 'stt.audio.delete', outcome: 'deleted' });
  });

  it('deletes the exact version the put wrote on a versioned bucket', async () => {
    const store = createMemoryAudioStore({ versioned: true });
    const { pipeline } = setup({ store });
    await pipeline.transcribe(input);
    expect(store.deletedVersions).toEqual(['v1']);
    expect(store.objects.size).toBe(0);
  });

  it('keeps the transcript as heard when the correction takes too long', async () => {
    const corrector = { correct: () => new Promise<string>(() => undefined) };
    const pipeline = createTranscriptionPipeline({
      provider: createFakeSttProvider({ result: { text: 'lucas staat op' } }),
      model: 'm',
      store: createMemoryAudioStore(),
      quota: allowAll,
      corrector,
      correctionTimeoutMs: 20,
    });
    expect(await pipeline.transcribe(input)).toMatchObject({
      text: 'lucas staat op',
      rawText: 'lucas staat op',
      corrected: false,
    });
  });

  it('reports a failed delete over an engine failure', async () => {
    const store = createMemoryAudioStore({ failDeletes: 2 });
    const { pipeline } = setup({ store, step: { error: 'unavailable' } });
    expect(await codeOf(pipeline.transcribe(input))).toBe('audio-delete-failed');
  });

  it('refuses invalid audio before counting quota or storing anything', async () => {
    const consumed: string[] = [];
    const quota: SttQuota = {
      consume: async (userId) => {
        consumed.push(userId);
        return { allowed: true, remaining: 1, resetsAt: new Date(0) };
      },
      refund: noRefund,
    };
    const { pipeline, store } = setup({ quota });
    const cases = [
      { ...input, contentType: 'audio/flac' },
      { ...input, contentType: 'audio/ogg' },
      { ...input, audio: new Uint8Array() },
      { ...input, audio: new Uint8Array(8 * 1024 * 1024 + 1).fill(0x1a) },
      { ...input, locale: '' },
    ];
    for (const c of cases) expect(await codeOf(pipeline.transcribe(c))).toBe('invalid-audio');
    expect(consumed).toEqual([]);
    expect(store.puts).toHaveLength(0);
  });

  it('logs provider, model, region, latency and outcome only: no text, audio or user', async () => {
    const { pipeline, logs } = setup({ step: { result: { text: 'Lukas zwemles' } } });
    await pipeline.transcribe(input);
    const call = logs.find((r) => r.event === 'stt.call');
    expect(call).toMatchObject({
      event: 'stt.call',
      provider: 'self-hosted',
      region: 'eu',
      model: 'dev-stt-model',
      outcome: 'ok',
    });
    for (const record of logs) {
      const keys = Object.keys(record);
      expect(STT_LOG_KEYS[record.event]).toEqual(expect.arrayContaining(keys));
      const json = JSON.stringify(record);
      expect(json).not.toMatch(/Lukas|zwemles|user-1|stt-audio/);
    }
  });

  it('logs the engine error code on failure', async () => {
    const { pipeline, logs } = setup({ step: { error: 'bad-response' } });
    await codeOf(pipeline.transcribe(input));
    expect(logs).toContainEqual(
      expect.objectContaining({ event: 'stt.call', outcome: 'bad-response' }),
    );
    expect(logs).toContainEqual({ event: 'stt.audio.delete', outcome: 'deleted' });
  });

  it('keeps error messages free of transcript text and audio', async () => {
    const { pipeline } = setup({ step: { result: { durationSeconds: 999, text: 'Lukas' } } });
    const error = (await pipeline.transcribe(input).catch((e: unknown) => e)) as Error;
    expect(error.message).not.toContain('Lukas');
  });
});
