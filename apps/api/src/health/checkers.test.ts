import { describe, expect, it } from 'vitest';
import { bucketChecker, modelServerChecker, postgresChecker, type FetchJson } from './checkers.js';

const signal = new AbortController().signal;

describe('postgresChecker', () => {
  it('is up with the pgvector version', async () => {
    const checker = postgresChecker(() => Promise.resolve([{ extversion: '0.8.1' }]));
    expect(await checker.check(signal)).toEqual({ status: 'up', detail: { pgvector: '0.8.1' } });
  });

  it('is down when pgvector is not installed', async () => {
    const checker = postgresChecker(() => Promise.resolve([]));
    expect(await checker.check(signal)).toEqual({ status: 'down', reason: 'pgvector_missing' });
  });

  it('is unconfigured without a database URL', async () => {
    expect(await postgresChecker(undefined).check(signal)).toEqual({ status: 'unconfigured' });
  });
});

describe('bucketChecker', () => {
  it.each([
    ['ok', { status: 'up', detail: { bucket: 'symbols' } }],
    ['missing', { status: 'down', reason: 'bucket_missing' }],
    ['forbidden', { status: 'down', reason: 'bucket_forbidden' }],
  ] as const)('maps %s', async (result, expected) => {
    const checker = bucketChecker('symbols', 'symbols', () => Promise.resolve(result));
    expect(checker.name).toBe('s3:symbols');
    expect(await checker.check(signal)).toEqual(expected);
  });

  it('checks the bucket it was given', async () => {
    const asked: string[] = [];
    const checker = bucketChecker('private', 'private', (bucket) => {
      asked.push(bucket);
      return Promise.resolve('ok');
    });
    await checker.check(signal);
    expect(asked).toEqual(['private']);
  });

  it('is unconfigured without a store', async () => {
    expect(await bucketChecker('private', 'private', undefined).check(signal)).toEqual({
      status: 'unconfigured',
    });
  });
});

describe('modelServerChecker', () => {
  const serving =
    (body: unknown, status = 200): FetchJson =>
    (url) => {
      calls.push(url);
      return Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
    };
  let calls: string[] = [];

  it('lists models on the OpenAI-compatible endpoint and finds the configured one', async () => {
    calls = [];
    const checker = modelServerChecker(
      'llm',
      { baseUrl: 'http://127.0.0.1:51434/', model: 'some-model' },
      serving({ data: [{ id: 'other' }, { id: 'some-model:latest' }] }),
    );
    expect(await checker.check(signal)).toEqual({ status: 'up', detail: { model: 'some-model' } });
    expect(calls).toEqual(['http://127.0.0.1:51434/v1/models']);
  });

  it('is down when the configured model is not pulled', async () => {
    const checker = modelServerChecker(
      'embeddings',
      { baseUrl: 'http://127.0.0.1:51435', model: 'missing-model' },
      serving({ data: [] }),
    );
    expect(await checker.check(signal)).toEqual({ status: 'down', reason: 'model_missing' });
  });

  it('is up without a configured model, and says so', async () => {
    const checker = modelServerChecker(
      'stt',
      { baseUrl: 'http://127.0.0.1:58000', model: undefined },
      serving({ data: [] }),
    );
    expect(await checker.check(signal)).toEqual({ status: 'up', detail: { model: 'not set' } });
  });

  it('treats an empty Ollama model list (data: null) as no models', async () => {
    // Ollama 0.12 answers /v1/models with { object: 'list', data: null } when nothing is pulled.
    const checker = modelServerChecker(
      'llm',
      { baseUrl: 'http://127.0.0.1:51434', model: undefined },
      serving({ object: 'list', data: null }),
    );
    expect(await checker.check(signal)).toEqual({ status: 'up', detail: { model: 'not set' } });
  });

  it.each([
    ['an HTTP error', serving({}, 500), 'http_500'],
    ['a body without data', serving({ models: [] }), 'unexpected_response'],
    ['an entry without an id', serving({ data: [{ name: 'x' }] }), 'unexpected_response'],
  ])('is down on %s', async (_label, fetchJson, reason) => {
    const checker = modelServerChecker('llm', { baseUrl: 'http://x', model: 'm' }, fetchJson);
    expect(await checker.check(signal)).toEqual({ status: 'down', reason });
  });

  it('is unconfigured without a base URL', async () => {
    expect(await modelServerChecker('llm', undefined, serving({})).check(signal)).toEqual({
      status: 'unconfigured',
    });
  });
});
