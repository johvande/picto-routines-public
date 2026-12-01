import { describe, expect, it } from 'vitest';
import { LlmProviderError } from './errors.js';
import { ANTHROPIC_FALLBACK_BETA } from './adapters/anthropic.js';
import {
  PERSONAL_MODELS,
  PERSONAL_PROVIDER_IDS,
  checkPersonalProvider,
  createPersonalProvider,
  defaultPersonalModel,
  isPersonalModel,
  keyHint,
  looksLikeProviderKey,
} from './personal.js';
import { createInMemoryQuotaStore } from './quota.js';
import { createLlmRouter, type PersonalProviderReader } from './router.js';
import { runStage } from './stage.js';
import { createFakeProvider } from './testing/fake-provider.js';
import { fixedResolver, recordedFetch, type FixtureReply } from './testing/recorded-fetch.js';
import type { ProvidersConfig } from './config.js';
import type { LlmLogRecord } from './logging.js';

// Bring your own key (ADR-0089): request shapes per provider with a parent's key, the
// connection test, and the router trying the parent's provider first.

const KEY = {
  anthropic: 'sk-ant-api03-test-key-not-real-0000000000',
  xai: 'xai-test-key-not-real-000000000000000000',
  gemini: 'AIzaTestKeyNotReal0000000000000000000000',
} as const;
const resolve = fixedResolver('203.0.113.10');

const toolAnswer = {
  anthropic: {
    model: 'claude-opus-5-5',
    content: [
      { type: 'thinking', thinking: '', signature: 'x' },
      { type: 'tool_use', id: 't', name: 'connection_check', input: { ok: true } },
    ],
    usage: { input_tokens: 10, output_tokens: 5 },
  },
  xai: {
    model: 'grok-4.7',
    choices: [
      {
        message: {
          role: 'assistant',
          tool_calls: [{ function: { name: 'connection_check', arguments: '{"ok":true}' } }],
        },
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  },
  gemini: {
    modelVersion: 'gemini-3.8-flash',
    candidates: [
      { content: { parts: [{ functionCall: { name: 'connection_check', args: { ok: true } } }] } },
    ],
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
  },
};

const ownWith = (provider: keyof typeof KEY, reply: FixtureReply, model?: string) => {
  const rec = recordedFetch(reply);
  const own = createPersonalProvider(
    provider,
    KEY[provider],
    model ?? defaultPersonalModel(provider),
    {
      fetch: rec.fetch,
      resolve,
    },
  );
  return { own, rec };
};

describe('personal providers: lists and key checks', () => {
  it('offers Claude, Grok and Gemini, each with a default model first', () => {
    expect(PERSONAL_PROVIDER_IDS).toEqual(['anthropic', 'xai', 'gemini']);
    expect(defaultPersonalModel('anthropic')).toBe('claude-opus-5-5');
    expect(defaultPersonalModel('xai')).toBe('grok-4.7');
    expect(defaultPersonalModel('gemini')).toBe('gemini-3.8-flash');
    for (const id of PERSONAL_PROVIDER_IDS) {
      for (const model of PERSONAL_MODELS[id]) expect(isPersonalModel(id, model)).toBe(true);
    }
    expect(isPersonalModel('anthropic', 'grok-4.7')).toBe(false);
    expect(isPersonalModel('xai', 'claude-opus-5-5')).toBe(false);
  });

  it('checks the rough shape of each provider key', () => {
    for (const id of PERSONAL_PROVIDER_IDS) expect(looksLikeProviderKey(id, KEY[id])).toBe(true);
    expect(looksLikeProviderKey('anthropic', KEY.xai)).toBe(false);
    expect(looksLikeProviderKey('xai', KEY.anthropic)).toBe(false);
    expect(looksLikeProviderKey('anthropic', ` ${KEY.anthropic}`)).toBe(false);
    expect(looksLikeProviderKey('gemini', 'short')).toBe(false);
  });

  it('shows only the last four characters', () => {
    expect(keyHint(KEY.anthropic)).toBe('0000');
  });
});

describe('personal providers: request shapes with a parent key', () => {
  it('Claude: the parent key, no temperature, tool chosen by the model, low effort, fallback', async () => {
    const { own, rec } = ownWith('anthropic', { body: toolAnswer.anthropic });
    expect(await checkPersonalProvider(own)).toEqual({ ok: true });
    const call = rec.calls[0];
    expect(call?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(call?.headers['x-api-key']).toBe(KEY.anthropic);
    expect(call?.headers['anthropic-beta']).toBe(ANTHROPIC_FALLBACK_BETA);
    const body = call?.body as Record<string, unknown>;
    expect(body).not.toHaveProperty('temperature');
    expect(body.tool_choice).toEqual({ type: 'auto' });
    expect(body.output_config).toEqual({ effort: 'low' });
    expect(body.fallbacks).toBe('default');
    expect(body.max_tokens).toBe(16_000);
    expect(String(body.system)).toContain('connection_check');
  });

  it('Claude Haiku: no server-side fallback (not offered for that model)', async () => {
    const { own, rec } = ownWith('anthropic', { body: toolAnswer.anthropic }, 'claude-haiku-5-5');
    await checkPersonalProvider(own);
    expect(rec.calls[0]?.headers).not.toHaveProperty('anthropic-beta');
    expect(rec.calls[0]?.body).not.toHaveProperty('fallbacks');
  });

  it('Grok: bearer key, no sampling fields or token limit, low reasoning, tool required', async () => {
    const { own, rec } = ownWith('xai', { body: toolAnswer.xai });
    expect(await checkPersonalProvider(own)).toEqual({ ok: true });
    const call = rec.calls[0];
    expect(call?.url).toBe('https://api.x.ai/v1/chat/completions');
    expect(call?.headers.authorization).toBe(`Bearer ${KEY.xai}`);
    const body = call?.body as Record<string, unknown>;
    for (const field of ['temperature', 'seed', 'max_tokens', 'max_completion_tokens']) {
      expect(body).not.toHaveProperty(field);
    }
    expect(body.reasoning_effort).toBe('low');
    expect(body.tool_choice).toBe('required');
    expect(own.provider.capabilities.seed).toBe(false);
  });

  it('Gemini 3 and later: the parent key, default temperature, room for thinking', async () => {
    const { own, rec } = ownWith('gemini', { body: toolAnswer.gemini });
    expect(await checkPersonalProvider(own)).toEqual({ ok: true });
    const call = rec.calls[0];
    expect(call?.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent',
    );
    expect(call?.headers['x-goog-api-key']).toBe(KEY.gemini);
    const config = (call?.body as { generationConfig: Record<string, unknown> }).generationConfig;
    expect(config).not.toHaveProperty('temperature');
    expect(config.maxOutputTokens).toBe(16_000);
  });

  it('every personal provider is outside the EU', () => {
    for (const id of PERSONAL_PROVIDER_IDS) {
      expect(createPersonalProvider(id, KEY[id], defaultPersonalModel(id)).provider.region).toBe(
        'non-eu',
      );
    }
  });
});

describe('connection test', () => {
  it.each([
    ['anthropic', 401, 'invalid-key'],
    ['xai', 403, 'invalid-key'],
    ['gemini', 400, 'invalid-key'],
    ['anthropic', 429, 'rate-limited'],
    ['xai', 500, 'unavailable'],
  ] as const)(
    '%s answering %i gives %s, without the key in the answer',
    async (id, status, reason) => {
      const { own } = ownWith(id, { status, body: { error: { message: `bad key ${KEY[id]}` } } });
      const result = await checkPersonalProvider(own);
      expect(result).toEqual({ ok: false, reason });
      expect(JSON.stringify(result)).not.toContain(KEY[id]);
    },
  );

  it('an answer in text instead of the tool is a bad response', async () => {
    const { own } = ownWith('anthropic', {
      body: { ...toolAnswer.anthropic, content: [{ type: 'text', text: 'hello' }] },
    });
    expect(await checkPersonalProvider(own)).toEqual({ ok: false, reason: 'bad-response' });
  });

  it('an empty key is refused before anything is sent', async () => {
    const rec = recordedFetch({ body: {} });
    const own = createPersonalProvider('anthropic', '  ', 'claude-opus-5-5', {
      fetch: rec.fetch,
      resolve,
    });
    expect(await checkPersonalProvider(own)).toEqual({ ok: false, reason: 'invalid-key' });
    expect(rec.calls).toHaveLength(0);
  });
});

describe('router with a parent provider', () => {
  const DAY = 86_400_000;
  const cfg: ProvidersConfig = {
    seed: 42,
    quota: { llm: { max: 100, windowMs: DAY } },
    selfHosted: {
      id: 'self-hosted',
      enabled: true,
      region: 'eu',
      models: { 'nl-BE': 'local-model' },
      baseUrl: 'http://127.0.0.1:51434/v1',
      timeoutMs: 1000,
    },
    fallbacks: [],
  };
  const ctx = { userId: 'user-1', locale: 'nl-BE' };
  const messages = [{ role: 'user' as const, content: 'opstaan, plassen' }];

  function setup(opts: { optIn: boolean; personal?: PersonalProviderReader }) {
    const local = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const logs: LlmLogRecord[] = [];
    const router = createLlmRouter({
      config: cfg,
      providers: [local],
      quota: createInMemoryQuotaStore({ limits: cfg.quota }),
      optIns: { nonEuAllowed: async () => opts.optIn },
      logger: { log: (r) => logs.push(r) },
      clearance: { cleared: [], hosts: {} },
      ...(opts.personal && { personal: opts.personal }),
    });
    return { router, local, logs };
  }

  const claude = () => createFakeProvider({ id: 'anthropic', region: 'non-eu' });
  const readerFor = (provider: ReturnType<typeof claude>): PersonalProviderReader => ({
    personalProvider: async () => ({ provider, model: 'claude-opus-5-5' }),
  });

  it('tries the parent provider first, with its model, and records that data left the EU', async () => {
    const own = claude();
    own.script({ content: '{"ok":true}' });
    const { router, local } = setup({ optIn: true, personal: readerFor(own) });
    const res = await router.complete(ctx, { messages });
    expect(res).toMatchObject({ provider: 'anthropic', modelId: 'claude-opus-5-5', leftEu: true });
    expect(own.calls).toHaveLength(1);
    expect(local.calls).toHaveLength(0);
    expect(await router.usesPersonalProvider?.('user-1')).toBe(true);
  });

  it('skips the parent provider without the non-EU opt-in and stays in the EU', async () => {
    const own = claude();
    const { router, local, logs } = setup({ optIn: false, personal: readerFor(own) });
    const res = await router.complete(ctx, { messages });
    expect(res).toMatchObject({ provider: 'self-hosted', leftEu: false });
    expect(own.calls).toHaveLength(0);
    expect(local.calls).toHaveLength(1);
    expect(logs).toContainEqual({
      event: 'llm.route.skip',
      provider: 'anthropic',
      reason: 'non-eu-no-opt-in',
    });
  });

  it('falls back to the default model when the parent provider fails', async () => {
    const own = claude();
    own.script(new LlmProviderError('anthropic', 'http-error', { status: 401 }));
    const { router, local } = setup({ optIn: true, personal: readerFor(own) });
    const res = await router.complete(ctx, { messages });
    expect(res).toMatchObject({ provider: 'self-hosted', leftEu: true });
    expect(local.calls).toHaveLength(1);
  });

  it('takes the configured route when the parent provider cannot be read', async () => {
    const { router, local } = setup({
      optIn: true,
      personal: { personalProvider: () => Promise.reject(new Error('db down')) },
    });
    const res = await router.complete(ctx, { messages });
    expect(res).toMatchObject({ provider: 'self-hosted', leftEu: false });
    expect(local.calls).toHaveLength(1);
    expect(await router.usesPersonalProvider?.('user-1')).toBe(false);
  });

  it('never logs the model output or the parent text', async () => {
    const own = claude();
    own.script({ content: '{"secret":"opstaan"}' });
    const { router, logs } = setup({ optIn: true, personal: readerFor(own) });
    await router.complete(ctx, { messages });
    expect(JSON.stringify(logs)).not.toContain('opstaan');
  });

  it('the harness stage skips its cache while the parent provider is on', async () => {
    const own = claude();
    own.script({ content: '{"v":1}' }, { content: '{"v":2}' });
    const { router, local } = setup({ optIn: true, personal: readerFor(own) });
    const stored = new Map<string, unknown>();
    const cache = {
      epoch: () => 0,
      get: (key: string) => stored.get(key) as never,
      set: (_a: string, key: string, value: unknown) => void stored.set(key, value),
      purgeAccount: () => undefined,
    };
    // A cached answer of the default model that must not be served.
    stored.set('any', {
      value: { v: 0 },
      provider: 'self-hosted',
      modelId: 'local-model',
      leftEu: false,
    });
    cache.get = () => stored.get('any') as never;
    const stage = {
      prompt: { ref: 'p@1', examplesFor: () => [] },
      system: 's',
      user: 'u',
      schemaName: 'x',
      schema: { type: 'object' },
      validate: (data: unknown) => ({ ok: true as const, value: data }),
      maxTokens: 100,
      contextDigest: 'd',
    };
    const out = await runStage(
      {
        router,
        targets: () => [{ provider: 'self-hosted', model: 'local-model' }],
        cache: cache as never,
        seed: 42,
      },
      ctx,
      stage as never,
      0,
      undefined,
    );
    expect(out.value).toEqual({ v: 1 });
    expect(out.provenance).toMatchObject({ modelProvider: 'anthropic', leftEu: true });
    expect(local.calls).toHaveLength(0);
  });
});
