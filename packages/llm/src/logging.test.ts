import { describe, expect, it } from 'vitest';
import { createAnthropicProvider } from './adapters/anthropic.js';
import { createSelfHostedProvider } from './adapters/self-hosted.js';
import type { ProvidersConfig } from './config.js';
import { LlmProviderError } from './errors.js';
import { LLM_CALL_LOG_KEYS, LLM_SKIP_LOG_KEYS, type LlmLogRecord } from './logging.js';
import { createInMemoryQuotaStore } from './quota.js';
import { createLlmRouter } from './router.js';
import { createFakeProvider } from './testing/fake-provider.js';
import { fixedResolver, recordedFetch } from './testing/recorded-fetch.js';

// CLAUDE.md section 9 and ADR-0082 point 5: provider-layer logs carry provider, model,
// latency and token counts only. Never prompt text, model output, labels or user IDs.

const PROMPT = 'SENTINEL-PROMPT Ochtend voor Lukas: opstaan, plassen';
const SYSTEM = 'SENTINEL-SYSTEM split into steps';
const COMPLETION = '{"label":"SENTINEL-COMPLETION Tanden poetsen"}';
const USER_ID = 'SENTINEL-USER-7f3a';
const BODY = 'SENTINEL-ERROR-BODY echo of opstaan';
const SENTINELS = ['SENTINEL', 'Lukas', 'opstaan', 'Tanden', USER_ID];

const DAY = 86_400_000;
const config: ProvidersConfig = {
  seed: 42,
  quota: { llm: { max: 100, windowMs: DAY } },
  selfHosted: {
    id: 'self-hosted',
    enabled: true,
    region: 'eu',
    models: { 'nl-BE': 'dev-model:7b' },
    baseUrl: 'http://models.test/v1',
    timeoutMs: 1000,
  },
  fallbacks: [
    { id: 'openai', enabled: true, region: 'non-eu', models: { 'nl-BE': 'hosted-model' } },
    { id: 'mistral', enabled: true, region: 'eu', models: { 'nl-BE': 'eu-model' } },
  ],
};

describe('provider-layer logging', () => {
  it('logs provider, model, latency and token counts only, with no content', async () => {
    let call = 0;
    // First call: HTTP 500 whose body echoes the prompt. Second (retry by caller): success.
    const rec = recordedFetch(() =>
      call++ === 0
        ? { status: 500, body: BODY }
        : {
            body: {
              model: 'dev-model:7b',
              choices: [{ message: { role: 'assistant', content: COMPLETION } }],
              usage: { prompt_tokens: 120, completion_tokens: 30 },
            },
          },
    );
    const selfHosted = createSelfHostedProvider({
      baseUrl: 'http://127.0.0.1:51434/v1',
      fetch: rec.fetch,
    });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    mistral.script(
      new LlmProviderError('mistral', 'bad-response', { cause: new Error(COMPLETION) }),
    );

    let clock = 1_000;
    const logs: LlmLogRecord[] = [];
    const router = createLlmRouter({
      config,
      providers: [selfHosted, openai, mistral],
      quota: createInMemoryQuotaStore({ limits: { llm: { max: 100, windowMs: DAY } } }),
      optIns: { nonEuAllowed: () => Promise.resolve(false) },
      logger: { log: (r) => logs.push(r) },
      now: () => (clock += 25),
      clearance: { cleared: ['openai', 'mistral'], hosts: {} },
    });
    const ctx = { userId: USER_ID, locale: 'nl-BE' };
    const request = {
      messages: [
        { role: 'system' as const, content: SYSTEM },
        { role: 'user' as const, content: PROMPT },
      ],
    };

    await expect(router.complete(ctx, request)).rejects.toThrow();
    const ok = await router.complete(ctx, request);
    expect(ok.content).toBe(COMPLETION);

    expect(logs).toEqual([
      {
        event: 'llm.call',
        provider: 'self-hosted',
        model: 'dev-model:7b',
        latencyMs: 25,
        promptTokens: null,
        completionTokens: null,
        cacheWriteTokens: null,
        cacheReadTokens: null,
        outcome: 'http-error',
      },
      { event: 'llm.route.skip', provider: 'openai', reason: 'non-eu-no-opt-in' },
      {
        event: 'llm.call',
        provider: 'mistral',
        model: 'eu-model',
        latencyMs: 25,
        promptTokens: null,
        completionTokens: null,
        cacheWriteTokens: null,
        cacheReadTokens: null,
        outcome: 'bad-response',
      },
      {
        event: 'llm.call',
        provider: 'self-hosted',
        model: 'dev-model:7b',
        latencyMs: 25,
        promptTokens: 120,
        completionTokens: 30,
        // Self-hosted reports no prompt cache counts.
        cacheWriteTokens: 0,
        cacheReadTokens: 0,
        outcome: 'ok',
      },
    ]);

    for (const record of logs) {
      const allowed: readonly string[] =
        record.event === 'llm.call' ? LLM_CALL_LOG_KEYS : LLM_SKIP_LOG_KEYS;
      expect(Object.keys(record).sort()).toEqual([...allowed].sort());
    }
    const serialised = JSON.stringify(logs);
    for (const sentinel of SENTINELS) expect(serialised).not.toContain(sentinel);
  });

  it('logs prompt cache token counts from the anthropic adapter, with no content', async () => {
    const rec = recordedFetch({
      body: {
        model: 'claude-sonnet-5-5',
        content: [{ type: 'text', text: COMPLETION }],
        usage: {
          input_tokens: 14,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 2811,
          output_tokens: 12,
        },
      },
    });
    const anthropic = createAnthropicProvider({
      authEnv: 'PICTO_ANTHROPIC_API_KEY',
      env: { PICTO_ANTHROPIC_API_KEY: 'test-key-not-real' },
      fetch: rec.fetch,
      resolve: fixedResolver('203.0.113.10'),
    });
    const logs: LlmLogRecord[] = [];
    const router = createLlmRouter({
      config: {
        ...config,
        selfHosted: { ...config.selfHosted, enabled: false },
        fallbacks: [
          {
            id: 'anthropic',
            enabled: true,
            region: 'non-eu',
            models: { 'nl-BE': 'claude-sonnet-5-5' },
          },
        ],
      },
      providers: [anthropic],
      quota: createInMemoryQuotaStore({ limits: { llm: { max: 100, windowMs: DAY } } }),
      optIns: { nonEuAllowed: () => Promise.resolve(true) },
      logger: { log: (r) => logs.push(r) },
      now: () => 0,
      clearance: { cleared: ['anthropic'], hosts: {} },
    });
    await router.complete(
      { userId: USER_ID, locale: 'nl-BE' },
      {
        messages: [
          { role: 'system', content: `${SYSTEM} ${'x'.repeat(4000)}` },
          { role: 'user', content: PROMPT },
        ],
      },
    );
    expect(logs).toEqual([
      { event: 'llm.route.skip', provider: 'self-hosted', reason: 'disabled' },
      {
        event: 'llm.call',
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
        latencyMs: 0,
        promptTokens: 14 + 2811,
        completionTokens: 12,
        cacheWriteTokens: 0,
        cacheReadTokens: 2811,
        outcome: 'ok',
      },
    ]);
    const serialised = JSON.stringify(logs);
    for (const sentinel of SENTINELS) expect(serialised).not.toContain(sentinel);
  });

  it('allows exactly the documented keys', () => {
    expect([...LLM_CALL_LOG_KEYS].sort()).toEqual(
      [
        'cacheReadTokens',
        'cacheWriteTokens',
        'completionTokens',
        'event',
        'latencyMs',
        'model',
        'outcome',
        'promptTokens',
        'provider',
      ].sort(),
    );
    expect([...LLM_SKIP_LOG_KEYS].sort()).toEqual(['event', 'provider', 'reason']);
  });
});
