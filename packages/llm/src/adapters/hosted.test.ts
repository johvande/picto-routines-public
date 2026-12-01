import { describe, expect, it } from 'vitest';
import { LlmProviderError } from '../errors.js';
import { LlmConfigError } from '../errors.js';
import { fixedResolver, recordedFetch, type FixtureReply } from '../testing/recorded-fetch.js';
import type {
  LlmProvider,
  LlmRequest,
  ProviderCapabilities,
  ProviderId,
  TokenUsage,
} from '../types.js';
import {
  ANTHROPIC_DEFAULT_MAX_TOKENS,
  createAnthropicProvider,
  jsonObjectText,
} from './anthropic.js';
import { createGeminiProvider } from './gemini.js';
import type { HostedOptions } from './hosted-http.js';
import anthropicFx from './fixtures/anthropic/exchanges.json' with { type: 'json' };
import geminiFx from './fixtures/gemini/exchanges.json' with { type: 'json' };
import mistralFx from './fixtures/mistral/exchanges.json' with { type: 'json' };
import openaiFx from './fixtures/openai/exchanges.json' with { type: 'json' };
import openrouterFx from './fixtures/openrouter/exchanges.json' with { type: 'json' };
import {
  createMistralProvider,
  createOpenAiProvider,
  createOpenRouterProvider,
} from './openai-compatible.js';

// The five hosted adapters (S-13) against their synthetic fixtures: request shape, the
// tool-call answer and each failure mapped to the existing error codes. No network: every
// adapter gets a recorded fetch, and the global fetch is blocked by the setup file.

const KEY = 'test-key-not-real';
const AUTH_ENV = 'PICTO_TEST_PROVIDER_API_KEY';

interface Exchange {
  status: number;
  body: unknown;
}
interface Fixtures {
  _fixture: { synthetic: boolean; recorded: boolean; apiVersion: string; note: string };
  request: { url: string; model?: string; headers: Record<string, string>; body: unknown };
  toolCall: Exchange;
  refusal: Exchange;
  rateLimit: Exchange;
  serverError: Exchange;
  malformed: Exchange;
}

interface Case {
  id: ProviderId;
  create: (options: HostedOptions) => LlmProvider;
  fixtures: Fixtures;
  capabilities: ProviderCapabilities;
  usage: TokenUsage;
  model: string;
}

const CASES: Case[] = [
  {
    id: 'openai',
    create: createOpenAiProvider,
    fixtures: openaiFx as Fixtures,
    capabilities: { structuredOutput: 'tool-calling', seed: true },
    usage: { promptTokens: 61, completionTokens: 12 },
    model: 'placeholder-model-2026-01-01',
  },
  {
    id: 'openrouter',
    create: createOpenRouterProvider,
    fixtures: openrouterFx as Fixtures,
    capabilities: { structuredOutput: 'tool-calling', seed: true },
    usage: { promptTokens: 61, completionTokens: 12 },
    model: 'placeholder-vendor/placeholder-model',
  },
  {
    id: 'mistral',
    create: createMistralProvider,
    fixtures: mistralFx as Fixtures,
    capabilities: { structuredOutput: 'tool-calling', seed: true },
    usage: { promptTokens: 61, completionTokens: 12 },
    model: 'placeholder-model',
  },
  {
    id: 'anthropic',
    create: createAnthropicProvider,
    fixtures: anthropicFx as Fixtures,
    // The Messages API has no seed parameter (LLM-07: seed where supported).
    capabilities: { structuredOutput: 'tool-calling', seed: false },
    // Prompt caching: cache counts are always reported, 0 when the answer has none.
    usage: { promptTokens: 61, completionTokens: 12, cacheWriteTokens: 0, cacheReadTokens: 0 },
    model: 'placeholder-model',
  },
  {
    id: 'gemini',
    create: createGeminiProvider,
    fixtures: geminiFx as Fixtures,
    capabilities: { structuredOutput: 'tool-calling', seed: true },
    usage: { promptTokens: 61, completionTokens: 12 },
    model: 'placeholder-model-001',
  },
];

const schema = {
  type: 'object',
  properties: { steps: { type: 'array', items: { type: 'string' } } },
  required: ['steps'],
};

const requestFor = (c: Case): LlmRequest => ({
  model: c.fixtures.request.model ?? (c.fixtures.request.body as { model: string }).model,
  messages: [
    { role: 'system', content: 'Split the routine into steps.' },
    { role: 'user', content: 'opstaan, plassen' },
  ],
  responseSchema: { name: 'parse_steps', schema },
  temperature: 0,
  seed: 42,
  maxTokens: 512,
});

const env = { [AUTH_ENV]: KEY };
/** Every name resolves to one public documentation address; no test uses real DNS. */
const resolve = fixedResolver('203.0.113.10');
const reply = (e: Exchange): FixtureReply => ({ status: e.status, body: e.body });

function leakText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current !== undefined && depth < 5; depth++) {
    parts.push(String(current), JSON.stringify(current));
    if (current instanceof Error) {
      parts.push(current.message, current.stack ?? '');
      current = current.cause;
    } else {
      current = undefined;
    }
  }
  return parts.join('\n');
}

async function providerError(promise: Promise<unknown>): Promise<LlmProviderError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LlmProviderError);
  const text = leakText(error);
  expect(text).not.toContain(KEY);
  expect(text).not.toContain('ECHO');
  expect(text).not.toContain('opstaan');
  return error as LlmProviderError;
}

const hanging = ((_input: unknown, init?: RequestInit) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  })) as typeof fetch;

describe.each(CASES)('hosted adapter $id', (c) => {
  const make = (fetchImpl: typeof fetch, extra: Partial<HostedOptions> = {}) =>
    c.create({ authEnv: AUTH_ENV, env, fetch: fetchImpl, resolve, ...extra });

  it('marks its fixture file as synthetic, not recorded, with the API version it assumes', () => {
    expect(c.fixtures._fixture.synthetic).toBe(true);
    expect(c.fixtures._fixture.recorded).toBe(false);
    expect(c.fixtures._fixture.apiVersion.length).toBeGreaterThan(0);
    expect(c.fixtures._fixture.note).toMatch(/re-record/i);
  });

  it('declares its ID, a non-EU region and tool calling', () => {
    const provider = make(recordedFetch({ body: {} }).fetch);
    expect(provider.id).toBe(c.id);
    expect(provider.region).toBe('non-eu');
    expect(provider.capabilities).toEqual(c.capabilities);
  });

  it('sends the fixture request: URL, auth header from the env var, body with the tool', async () => {
    const rec = recordedFetch(reply(c.fixtures.toolCall));
    await make(rec.fetch).complete(requestFor(c));
    expect(rec.calls).toHaveLength(1);
    const [call] = rec.calls;
    expect(call?.url).toBe(c.fixtures.request.url);
    expect(call?.method).toBe('POST');
    expect(call?.body).toEqual(c.fixtures.request.body);
    for (const [name, value] of Object.entries(c.fixtures.request.headers)) {
      expect(call?.headers[name.toLowerCase()]).toBe(value.replace('{{API_KEY}}', KEY));
    }
    expect(JSON.stringify(call?.body)).not.toContain(KEY);
    expect(call?.url).not.toContain(KEY);
  });

  it('refuses a foreign base URL host at creation', () => {
    const rec = recordedFetch(reply(c.fixtures.toolCall));
    for (const baseUrl of [
      'https://eu-proxy.example.test/base/',
      'https://api.openai.com.evil.test/v1',
      'http://api.openai.com/v1',
    ]) {
      expect(() => make(rec.fetch, { baseUrl })).toThrow(LlmConfigError);
    }
    expect(rec.calls).toHaveLength(0);
  });

  it('uses a base URL whose host is on its own register row', async () => {
    const rec = recordedFetch(reply(c.fixtures.toolCall));
    await make(rec.fetch, {
      baseUrl: 'https://eu-proxy.example.test/base/',
      registerHosts: ['eu-proxy.example.test'],
    }).complete(requestFor(c));
    expect(rec.calls[0]?.url.startsWith('https://eu-proxy.example.test/base/')).toBe(true);
    expect(rec.calls[0]?.url).not.toContain('base//');
  });

  it('refuses without sending when its host resolves to a private address', async () => {
    const rec = recordedFetch(reply(c.fixtures.toolCall));
    const provider = make(rec.fetch, { resolve: fixedResolver('10.1.2.3') });
    expect((await providerError(provider.complete(requestFor(c)))).code).toBe('refused');
    expect(rec.calls).toHaveLength(0);
  });

  it('fails closed without sending when the resolver fails', async () => {
    const rec = recordedFetch(reply(c.fixtures.toolCall));
    const failing = async () => {
      throw new Error('SERVFAIL');
    };
    const provider = make(rec.fetch, { resolve: failing });
    expect((await providerError(provider.complete(requestFor(c)))).code).toBe('refused');
    expect(rec.calls).toHaveLength(0);
  });

  it('returns the tool call arguments as content, with model and token usage', async () => {
    const provider = make(recordedFetch(reply(c.fixtures.toolCall)).fetch);
    const response = await provider.complete(requestFor(c));
    expect(JSON.parse(response.content)).toEqual({ steps: ['opstaan', 'plassen'] });
    expect(response.model).toBe(c.model);
    expect(response.usage).toEqual(c.usage);
  });

  it('maps a refusal or an answer without the tool call to bad-response', async () => {
    const provider = make(recordedFetch(reply(c.fixtures.refusal)).fetch);
    expect((await providerError(provider.complete(requestFor(c)))).code).toBe('bad-response');
  });

  it('maps a call to another tool to bad-response', async () => {
    const renamed = JSON.parse(
      JSON.stringify(c.fixtures.toolCall.body).replaceAll('parse_steps', 'other_tool'),
    ) as unknown;
    const provider = make(recordedFetch({ body: renamed }).fetch);
    expect((await providerError(provider.complete(requestFor(c)))).code).toBe('bad-response');
  });

  it('maps a 429 to http-error with status 429', async () => {
    const provider = make(recordedFetch(reply(c.fixtures.rateLimit)).fetch);
    const error = await providerError(provider.complete(requestFor(c)));
    expect(error).toMatchObject({ code: 'http-error', status: 429, provider: c.id });
  });

  it('maps a server error to http-error with its status', async () => {
    const provider = make(recordedFetch(reply(c.fixtures.serverError)).fetch);
    const error = await providerError(provider.complete(requestFor(c)));
    expect(error).toMatchObject({ code: 'http-error', status: c.fixtures.serverError.status });
  });

  it('maps malformed JSON to bad-response', async () => {
    const provider = make(recordedFetch(reply(c.fixtures.malformed)).fetch);
    expect((await providerError(provider.complete(requestFor(c)))).code).toBe('bad-response');
  });

  it('maps its own timeout to timeout and a caller abort after sending to unavailable', async () => {
    const timed = make(hanging, { timeoutMs: 5 });
    expect((await providerError(timed.complete(requestFor(c)))).code).toBe('timeout');

    const controller = new AbortController();
    const abortOnSend = (async (input: string, init?: RequestInit) => {
      controller.abort();
      return hanging(input, init);
    }) as typeof fetch;
    const pending = make(abortOnSend).complete(requestFor(c), { signal: controller.signal });
    expect((await providerError(pending)).code).toBe('unavailable');
  });

  it('refuses without sending anything when the key variable is unset', async () => {
    const rec = recordedFetch(reply(c.fixtures.toolCall));
    const provider = c.create({ authEnv: AUTH_ENV, env: {}, resolve, fetch: rec.fetch });
    expect((await providerError(provider.complete(requestFor(c)))).code).toBe('refused');
    expect(rec.calls).toHaveLength(0);
  });

  it('by default sends over the pinned transport, which the test guard blocks', async () => {
    const provider = c.create({ authEnv: AUTH_ENV, env, resolve });
    expect((await providerError(provider.complete(requestFor(c)))).code).toBe('unavailable');
  });

  it('by default uses the system resolver, which the test guard blocks: nothing is sent', async () => {
    const provider = c.create({ authEnv: AUTH_ENV, env });
    expect((await providerError(provider.complete(requestFor(c)))).code).toBe('refused');
  });
});

describe('OpenAI-compatible tool call lookup', () => {
  it('picks the call to the requested tool, not just the first call', async () => {
    const body = {
      model: 'm',
      choices: [
        {
          message: {
            tool_calls: [
              { type: 'function', function: { name: 'other_tool', arguments: '{"x":1}' } },
              { type: 'function', function: { name: 'parse_steps', arguments: '{"steps":[]}' } },
            ],
          },
        },
      ],
    };
    const provider = createOpenAiProvider({
      authEnv: AUTH_ENV,
      env,
      resolve,
      fetch: recordedFetch({ body }).fetch,
    });
    const openai = CASES.find((c) => c.id === 'openai') as Case;
    expect((await provider.complete(requestFor(openai))).content).toBe('{"steps":[]}');
  });
});

describe('OpenRouter error object in a 200 answer', () => {
  it('maps it to http-error with the upstream status', async () => {
    const fx = openrouterFx as unknown as Fixtures & { errorInBody: Exchange };
    const provider = createOpenRouterProvider({
      authEnv: AUTH_ENV,
      env,
      resolve,
      fetch: recordedFetch(reply(fx.errorInBody)).fetch,
    });
    const openrouter = CASES.find((c) => c.id === 'openrouter') as Case;
    const error = await providerError(provider.complete(requestFor(openrouter)));
    expect(error).toMatchObject({ code: 'http-error', status: 502 });
  });
});

describe('Anthropic message mapping', () => {
  it('joins system messages into `system`, keeps the turns and defaults max_tokens', async () => {
    const rec = recordedFetch(reply((anthropicFx as Fixtures).toolCall));
    await createAnthropicProvider({ authEnv: AUTH_ENV, env, resolve, fetch: rec.fetch })
      .complete({
        model: 'm',
        messages: [
          { role: 'system', content: 'A' },
          { role: 'user', content: 'u1' },
          { role: 'assistant', content: 'a1' },
          { role: 'system', content: 'B' },
          { role: 'user', content: 'u2' },
        ],
      })
      .catch(() => undefined); // Only the request matters here.
    expect(rec.calls[0]?.body).toEqual({
      model: 'm',
      system: 'A\n\nB',
      messages: [
        { role: 'user', content: 'u1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'u2' },
      ],
      temperature: 0,
      max_tokens: ANTHROPIC_DEFAULT_MAX_TOKENS,
    });
  });

  it('returns the text blocks when no schema is asked for', async () => {
    const body = {
      ...((anthropicFx as Fixtures).toolCall.body as object),
      content: [
        { type: 'text', text: '{"a":' },
        { type: 'text', text: '1}' },
      ],
    };
    const provider = createAnthropicProvider({
      authEnv: AUTH_ENV,
      env,
      resolve,
      fetch: recordedFetch({ body }).fetch,
    });
    const response = await provider.complete({
      model: 'm',
      messages: [{ role: 'user', content: 'x' }],
    });
    expect(response.content).toBe('{"a":1}');
  });
  describe('a current model answering in text instead of the tool (few-shot JSON)', () => {
    const schemaRequest = (model: string) => ({
      model,
      messages: [{ role: 'user' as const, content: 'x' }],
      responseSchema: { name: 'emit_steps', schema: { type: 'object' } },
    });
    const textAnswer = (text: string, stopReason = 'end_turn') => ({
      body: {
        ...((anthropicFx as Fixtures).toolCall.body as object),
        stop_reason: stopReason,
        content: [{ type: 'text', text }],
      },
    });
    const provider = (r: FixtureReply) =>
      createAnthropicProvider({ authEnv: AUTH_ENV, env, resolve, fetch: recordedFetch(r).fetch });

    it.each(['{"steps":[]}', '```json\n{"steps":[]}\n```'])(
      'accepts one JSON object as text: %j',
      async (text) => {
        const res = await provider(textAnswer(text)).complete(schemaRequest('claude-opus-5-5'));
        expect(res.content).toBe('{"steps":[]}');
      },
    );

    it('refuses prose, a refusal, and text from a legacy model (forced tool)', async () => {
      for (const [r, model] of [
        [textAnswer('Here are the steps.'), 'claude-opus-5-5'],
        [textAnswer('{"steps":[]}', 'refusal'), 'claude-opus-5-5'],
        [textAnswer('{"steps":[]}'), 'claude-3-5-haiku'],
      ] as const) {
        const error = await providerError(provider(r).complete(schemaRequest(model)));
        expect(error).toMatchObject({ code: 'bad-response' });
      }
    });

    it('jsonObjectText takes objects only', () => {
      expect(jsonObjectText(' {"a":1} ')).toBe('{"a":1}');
      expect(jsonObjectText('[1]')).toBeNull();
      expect(jsonObjectText('{"a":')).toBeNull();
    });
  });
});

describe('Gemini request mapping', () => {
  it('puts the model in the path, URL-encoded, and maps assistant turns to `model`', async () => {
    const rec = recordedFetch(reply((geminiFx as Fixtures).toolCall));
    await createGeminiProvider({ authEnv: AUTH_ENV, env, resolve, fetch: rec.fetch })
      .complete({
        model: '../x y?z',
        messages: [
          { role: 'user', content: 'u1' },
          { role: 'assistant', content: 'a1' },
        ],
      })
      .catch(() => undefined); // Only the request matters here.
    expect(rec.calls[0]?.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/..%2Fx%20y%3Fz:generateContent',
    );
    expect(rec.calls[0]?.body).toEqual({
      contents: [
        { role: 'user', parts: [{ text: 'u1' }] },
        { role: 'model', parts: [{ text: 'a1' }] },
      ],
      generationConfig: { temperature: 0 },
    });
  });

  it('maps a function call without args to bad-response', async () => {
    const body = {
      candidates: [
        { content: { role: 'model', parts: [{ functionCall: { name: 'parse_steps' } }] } },
      ],
    };
    const provider = createGeminiProvider({
      authEnv: AUTH_ENV,
      env,
      resolve,
      fetch: recordedFetch({ body }).fetch,
    });
    const gemini = CASES.find((c) => c.id === 'gemini') as Case;
    expect((await providerError(provider.complete(requestFor(gemini)))).code).toBe('bad-response');
  });

  it('maps a candidate stopped for safety to bad-response', async () => {
    const body = {
      candidates: [{ finishReason: 'SAFETY', index: 0 }],
      modelVersion: 'placeholder-model-001',
    };
    const provider = createGeminiProvider({
      authEnv: AUTH_ENV,
      env,
      resolve,
      fetch: recordedFetch({ body }).fetch,
    });
    const gemini = CASES.find((c) => c.id === 'gemini') as Case;
    expect((await providerError(provider.complete(requestFor(gemini)))).code).toBe('bad-response');
  });
});
