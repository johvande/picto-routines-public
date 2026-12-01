import { describe, expect, it } from 'vitest';
import type { ProvidersConfig } from '../config.js';
import { LlmNoEligibleProviderError, LlmProviderError } from '../errors.js';
import { createInMemoryQuotaStore } from '../quota.js';
import { createLlmRouter } from '../router.js';
import { fixedResolver, recordedFetch } from '../testing/recorded-fetch.js';
import type { LlmRequest } from '../types.js';
import { createProvidersFromConfig } from './from-config.js';
import chatCompletion from './fixtures/self-hosted/chat-completion.json' with { type: 'json' };
import { createSelfHostedProvider, DEFAULT_SELF_HOSTED_BASE_URL } from './self-hosted.js';

const request: LlmRequest = {
  model: 'dev-model:7b',
  messages: [
    { role: 'system', content: 'Split the routine into steps.' },
    { role: 'user', content: 'opstaan, plassen' },
  ],
};

async function providerError(promise: Promise<unknown>): Promise<LlmProviderError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LlmProviderError);
  return error as LlmProviderError;
}

describe('self-hosted adapter', () => {
  it('declares itself as the EU self-hosted provider with JSON Schema output and seed', () => {
    const provider = createSelfHostedProvider({ fetch: recordedFetch({ body: {} }).fetch });
    expect(provider.id).toBe('self-hosted');
    expect(provider.region).toBe('eu');
    expect(provider.capabilities).toEqual({ structuredOutput: 'json-schema', seed: true });
  });

  it('defaults to the dev Ollama endpoint on port 51434', () => {
    expect(DEFAULT_SELF_HOSTED_BASE_URL).toBe('http://127.0.0.1:51434/v1');
  });

  it('posts an OpenAI-compatible chat completion with temperature 0 by default', async () => {
    const rec = recordedFetch({ body: chatCompletion });
    const provider = createSelfHostedProvider({
      baseUrl: 'http://127.0.0.1:8080/v1/',
      fetch: rec.fetch,
    });
    await provider.complete({ ...request, seed: 7, maxTokens: 512 });
    expect(rec.calls).toHaveLength(1);
    expect(rec.calls[0]?.url).toBe('http://127.0.0.1:8080/v1/chat/completions');
    expect(rec.calls[0]?.method).toBe('POST');
    expect(rec.calls[0]?.body).toEqual({
      model: 'dev-model:7b',
      messages: request.messages,
      temperature: 0,
      seed: 7,
      max_tokens: 512,
      stream: false,
    });
  });

  // QA1-3, ADR-0086: Qwen3's thinking used the label stage's whole output budget. Ollama's
  // OpenAI endpoint ignores `think: false` and honours `reasoning_effort: "none"`.
  it('asks the server to skip thinking when thinking is off', async () => {
    const rec = recordedFetch({ body: chatCompletion });
    const provider = createSelfHostedProvider({ thinking: false, fetch: rec.fetch });
    await provider.complete(request);
    expect(rec.calls[0]?.body).toMatchObject({ reasoning_effort: 'none' });
  });

  it.each([
    ['not set', {}],
    ['on', { thinking: true }],
  ])(
    'sends no reasoning field when thinking is %s, so other servers see the same request',
    async (_name, setting) => {
      const rec = recordedFetch({ body: chatCompletion });
      const provider = createSelfHostedProvider({ ...setting, fetch: rec.fetch });
      await provider.complete(request);
      expect(Object.keys(rec.calls[0]?.body as object).sort()).toEqual([
        'messages',
        'model',
        'stream',
        'temperature',
      ]);
    },
  );

  it('asks for JSON Schema constrained output when a response schema is given', async () => {
    const rec = recordedFetch({ body: chatCompletion });
    const provider = createSelfHostedProvider({ fetch: rec.fetch });
    const schema = { type: 'object', properties: { steps: { type: 'array' } } };
    await provider.complete({ ...request, responseSchema: { name: 'parse_steps', schema } });
    expect(rec.calls[0]?.url).toBe('http://127.0.0.1:51434/v1/chat/completions');
    expect(rec.calls[0]?.body).toMatchObject({
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'parse_steps', schema, strict: true },
      },
    });
  });

  it('maps content, model and token usage from the response', async () => {
    const provider = createSelfHostedProvider({
      fetch: recordedFetch({ body: chatCompletion }).fetch,
    });
    await expect(provider.complete(request)).resolves.toEqual({
      content: '{"steps":[]}',
      model: 'dev-model:7b',
      usage: { promptTokens: 42, completionTokens: 7 },
    });
  });

  it('reports null token counts and the requested model when the server omits them', async () => {
    const bare: Record<string, unknown> = { ...chatCompletion };
    delete bare.usage;
    delete bare.model;
    const provider = createSelfHostedProvider({ fetch: recordedFetch({ body: bare }).fetch });
    const response = await provider.complete(request);
    expect(response.usage).toEqual({ promptTokens: null, completionTokens: null });
    expect(response.model).toBe('dev-model:7b');
  });

  it('turns an HTTP error into http-error without echoing the response body', async () => {
    const provider = createSelfHostedProvider({
      fetch: recordedFetch({ status: 500, body: 'SECRET-PROMPT-ECHO opstaan, plassen' }).fetch,
    });
    const error = await providerError(provider.complete(request));
    expect(error.code).toBe('http-error');
    expect(error.status).toBe(500);
    expect(error.message).not.toContain('SECRET');
    expect(error.message).not.toContain('opstaan');
  });

  it('turns a malformed body into bad-response', async () => {
    const notJson = createSelfHostedProvider({
      fetch: recordedFetch({ body: 'not json {' }).fetch,
    });
    expect((await providerError(notJson.complete(request))).code).toBe('bad-response');

    const noContent = createSelfHostedProvider({
      fetch: recordedFetch({ body: { choices: [] } }).fetch,
    });
    expect((await providerError(noContent.complete(request))).code).toBe('bad-response');
  });

  it('refuses Ollama cloud models without calling the server (S03-6)', async () => {
    const rec = recordedFetch({ body: chatCompletion });
    const provider = createSelfHostedProvider({ fetch: rec.fetch });
    const error = await providerError(
      provider.complete({ ...request, model: 'gpt-oss:120b-cloud' }),
    );
    expect(error.code).toBe('refused');
    expect(rec.calls).toHaveLength(0);

    const upper = await providerError(provider.complete({ ...request, model: 'Big:1T-CLOUD' }));
    expect(upper.code).toBe('refused');
    expect(rec.calls).toHaveLength(0);

    for (const model of ['model:cloud', 'Model:CLOUD', 'gpt-oss:Cloud']) {
      expect((await providerError(provider.complete({ ...request, model }))).code).toBe('refused');
    }
    expect(rec.calls).toHaveLength(0);
  });

  it('turns a connection failure into unavailable', async () => {
    const provider = createSelfHostedProvider({
      fetch: (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch,
    });
    expect((await providerError(provider.complete(request))).code).toBe('unavailable');
  });

  it('turns a timeout into timeout', async () => {
    const hanging = ((_input: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      })) as typeof fetch;
    const provider = createSelfHostedProvider({ fetch: hanging, timeoutMs: 5 });
    expect((await providerError(provider.complete(request))).code).toBe('timeout');
  });

  it('uses the global fetch at call time, which the test guard blocks', async () => {
    const provider = createSelfHostedProvider();
    const error = await providerError(provider.complete(request));
    expect(error.code).toBe('unavailable');
    expect(error.cause).toMatchObject({ name: 'NetworkBlockedError' });
  });

  it('refuses redirects, so a local proxy cannot forward the prompt elsewhere', async () => {
    let seen: RequestInit | undefined;
    const spy = (async (_input: unknown, init?: RequestInit) => {
      seen = init;
      return new Response(JSON.stringify(chatCompletion), { status: 200 });
    }) as typeof fetch;
    await createSelfHostedProvider({ fetch: spy }).complete(request);
    expect(seen?.redirect).toBe('error');
  });

  it('turns a time limit the timers refuse into refused, sending nothing', async () => {
    const rec = recordedFetch({ body: chatCompletion });
    const provider = createSelfHostedProvider({ fetch: rec.fetch, timeoutMs: 2 ** 40 });
    expect((await providerError(provider.complete(request))).code).toBe('refused');
    expect(rec.calls).toHaveLength(0);
  });
});

describe('self-hosted adapter: what counts as EU (S-13 review)', () => {
  it.each([
    'http://127.0.0.1:51434/v1',
    'http://[::1]:8080/v1',
    'http://10.0.0.5:8000/v1',
    'http://localhost:11434/v1',
    'http://ollama:11434/v1',
  ])('counts the local host of %s as EU', (baseUrl) => {
    expect(createSelfHostedProvider({ baseUrl }).region).toBe('eu');
  });

  it.each([
    'https://api.openai.com/v1',
    'https://self-hosted-llm.invalid/v1',
    'http://8.8.8.8/v1',
    'http://[::ffff:127.0.0.1]/v1',
    'http://169.254.169.254/v1',
  ])('does not count %s as EU', (baseUrl) => {
    expect(createSelfHostedProvider({ baseUrl }).region).toBe('non-eu');
  });

  it('counts a public host as EU only when it is written exactly on its register row', () => {
    const baseUrl = 'https://llm.own-servers.example/v1';
    expect(createSelfHostedProvider({ baseUrl }).region).toBe('non-eu');
    expect(createSelfHostedProvider({ baseUrl, euHosts: ['llm.own-servers.example'] }).region).toBe(
      'eu',
    );
    expect(createSelfHostedProvider({ baseUrl, euHosts: ['own-servers.example'] }).region).toBe(
      'non-eu',
    );
  });

  it('refuses without sending when a local name resolves to a public address', async () => {
    const rec = recordedFetch({ body: chatCompletion });
    const provider = createSelfHostedProvider({
      baseUrl: 'http://ollama:11434/v1',
      fetch: rec.fetch,
      resolve: fixedResolver('10.0.0.5', '8.8.8.8'),
    });
    expect((await providerError(provider.complete(request))).code).toBe('refused');
    expect(rec.calls).toHaveLength(0);
  });

  it('sends when a local name resolves to local addresses only', async () => {
    const rec = recordedFetch({ body: chatCompletion });
    const provider = createSelfHostedProvider({
      baseUrl: 'http://ollama:11434/v1',
      fetch: rec.fetch,
      resolve: fixedResolver('10.0.0.5'),
    });
    await provider.complete(request);
    expect(rec.calls).toHaveLength(1);
  });

  it('fails closed without sending when the resolver fails', async () => {
    const rec = recordedFetch({ body: chatCompletion });
    const provider = createSelfHostedProvider({
      baseUrl: 'http://ollama:11434/v1',
      fetch: rec.fetch,
      resolve: async () => {
        throw new Error('SERVFAIL');
      },
    });
    expect((await providerError(provider.complete(request))).code).toBe('refused');
    expect(rec.calls).toHaveLength(0);
  });

  it('by default resolves with the system resolver, which the test guard blocks', async () => {
    const rec = recordedFetch({ body: chatCompletion });
    const provider = createSelfHostedProvider({ baseUrl: 'http://ollama/v1', fetch: rec.fetch });
    expect((await providerError(provider.complete(request))).code).toBe('refused');
    expect(rec.calls).toHaveLength(0);
  });
});

describe('self-hosted on a public host through the router (S-13 review)', () => {
  const config = (): ProvidersConfig => ({
    seed: 42,
    quota: { llm: { max: 100, windowMs: 86_400_000 } },
    selfHosted: {
      id: 'self-hosted',
      enabled: true,
      region: 'eu',
      models: { 'nl-BE': 'dev-model' },
      baseUrl: 'https://api.openai.com/v1',
      timeoutMs: 1000,
    },
    fallbacks: [],
  });
  const routerFor = (nonEuAllowed: boolean, rec: ReturnType<typeof recordedFetch>) => {
    const cfg = config();
    return createLlmRouter({
      config: cfg,
      providers: createProvidersFromConfig(cfg, {
        fetch: rec.fetch,
        resolve: fixedResolver('203.0.113.10'),
      }),
      quota: createInMemoryQuotaStore({ limits: cfg.quota }),
      optIns: { nonEuAllowed: async () => nonEuAllowed },
      logger: { log: () => undefined },
    });
  };
  const ctx = { userId: 'u1', locale: 'nl-BE' };

  it('is not treated as EU: without the opt-in nothing is sent', async () => {
    const rec = recordedFetch({ body: chatCompletion });
    await expect(routerFor(false, rec).complete(ctx, request)).rejects.toBeInstanceOf(
      LlmNoEligibleProviderError,
    );
    expect(rec.calls).toHaveLength(0);
  });

  it('is used only after the opt-in, and then marks leftEu', async () => {
    const rec = recordedFetch({ body: chatCompletion });
    const routed = await routerFor(true, rec).complete(ctx, request);
    expect(routed).toMatchObject({ provider: 'self-hosted', region: 'non-eu', leftEu: true });
    expect(rec.calls).toHaveLength(1);
  });
});
