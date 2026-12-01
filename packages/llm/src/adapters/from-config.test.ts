import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseProvidersConfig } from '../config.js';
import { LlmUnavailableError } from '../errors.js';
import { createLlmRouter } from '../router.js';
import { createInMemoryQuotaStore } from '../quota.js';
import { fixedResolver, recordedFetch } from '../testing/recorded-fetch.js';
import { createProvidersFromConfig } from './from-config.js';

const example = () =>
  JSON.parse(
    readFileSync(new URL('../../../../config/providers.example.json', import.meta.url), 'utf8'),
  ) as Record<string, unknown>;

const resolve = fixedResolver('203.0.113.10');
const HOSTED = ['openrouter', 'openai', 'gemini', 'anthropic', 'mistral'];

const allEnabled = () => {
  const data = example();
  data.fallbacks = HOSTED.map((id) => ({
    id,
    enabled: true,
    region: 'non-eu',
    authEnv: `PICTO_${id.toUpperCase()}_API_KEY`,
    models: {},
  }));
  return data;
};

describe('adapters from the providers config', () => {
  it('builds only the enabled adapters: for the example that is self-hosted alone', () => {
    const providers = createProvidersFromConfig(parseProvidersConfig(example()), { env: {} });
    expect(providers.map((p) => [p.id, p.region])).toEqual([['self-hosted', 'eu']]);
  });

  it('passes selfHosted.thinking to the self-hosted adapter (QA1-3)', async () => {
    const rec = recordedFetch({ body: { choices: [{ message: { content: '{}' } }] } });
    const [self] = createProvidersFromConfig(parseProvidersConfig(example()), {
      env: {},
      fetch: rec.fetch,
    });
    await self?.complete({ model: 'm', messages: [{ role: 'user', content: 'x' }] });
    expect(rec.calls[0]?.body).toMatchObject({ reasoning_effort: 'none' });
  });

  it('builds every enabled hosted adapter with its declared region', () => {
    const providers = createProvidersFromConfig(parseProvidersConfig(allEnabled()), { env: {} });
    expect(providers.map((p) => [p.id, p.region])).toEqual([
      ['self-hosted', 'eu'],
      ['openrouter', 'non-eu'],
      ['openai', 'non-eu'],
      ['gemini', 'non-eu'],
      ['anthropic', 'non-eu'],
      ['mistral', 'non-eu'],
    ]);
    expect(providers.every((p) => p.capabilities.structuredOutput)).toBe(true);
  });

  it('does not build a disabled self-hosted adapter either', () => {
    const data = example();
    data.selfHosted = { ...(data.selfHosted as object), enabled: false };
    expect(createProvidersFromConfig(parseProvidersConfig(data), { env: {} })).toEqual([]);
  });

  it('skips a fallback without authEnv (allowed only while disabled)', () => {
    const data = example();
    data.fallbacks = [{ id: 'openai', enabled: false, region: 'non-eu', models: {} }];
    const ids = createProvidersFromConfig(parseProvidersConfig(data), { env: {} }).map((p) => p.id);
    expect(ids).toEqual(['self-hosted']);
  });

  it('passes the self-hosted register hosts on, so a listed own server counts as EU', () => {
    const data = example();
    data.selfHosted = {
      ...(data.selfHosted as object),
      baseUrl: 'https://llm.own-servers.example/v1',
    };
    const config = parseProvidersConfig(data);
    const [without] = createProvidersFromConfig(config, { env: {} });
    expect(without?.region).toBe('non-eu');
    const [listed] = createProvidersFromConfig(config, {
      env: {},
      clearance: { cleared: [], hosts: { 'self-hosted': ['llm.own-servers.example'] } },
    });
    expect(listed?.region).toBe('eu');
  });

  it('keeps leftEu false when a non-EU adapter has no key: nothing was sent', async () => {
    const data = example();
    data.selfHosted = { ...(data.selfHosted as object), enabled: false };
    data.fallbacks = [
      {
        id: 'openai',
        enabled: true,
        region: 'non-eu',
        authEnv: 'PICTO_OPENAI_API_KEY',
        models: { 'nl-BE': 'placeholder-model' },
      },
    ];
    const config = parseProvidersConfig(data);
    const rec = recordedFetch({ body: {} });
    const router = createLlmRouter({
      config,
      providers: createProvidersFromConfig(config, { env: {}, fetch: rec.fetch, resolve }),
      quota: createInMemoryQuotaStore({ limits: config.quota }),
      optIns: { nonEuAllowed: async () => true },
      logger: { log: () => undefined },
      clearance: { cleared: ['openai'], hosts: {} },
    });
    const error = await router
      .complete({ userId: 'u1', locale: 'nl-BE' }, { messages: [{ role: 'user', content: 'x' }] })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmUnavailableError);
    expect(error).toMatchObject({
      leftEu: false,
      attempts: [{ provider: 'openai', code: 'refused' }],
    });
    expect(rec.calls).toHaveLength(0);
  });

  it('wires the register host, the key variable and the fetch into an adapter the router can use', async () => {
    const data = example();
    data.selfHosted = { ...(data.selfHosted as object), enabled: false };
    data.fallbacks = [
      {
        id: 'mistral',
        enabled: true,
        region: 'non-eu',
        authEnv: 'PICTO_MISTRAL_API_KEY',
        baseUrl: 'https://mistral.example.test/v1',
        models: { 'nl-BE': 'placeholder-model' },
      },
    ];
    const clearance = { cleared: ['mistral'], hosts: { mistral: ['mistral.example.test'] } };
    const config = parseProvidersConfig(data, { registerHosts: clearance.hosts });
    const rec = recordedFetch({
      body: { model: 'placeholder-model', choices: [{ message: { content: '{}' } }] },
    });
    const router = createLlmRouter({
      config,
      providers: createProvidersFromConfig(config, {
        env: { PICTO_MISTRAL_API_KEY: 'test-key-not-real' },
        fetch: rec.fetch,
        resolve,
        clearance,
      }),
      quota: createInMemoryQuotaStore({ limits: config.quota }),
      optIns: { nonEuAllowed: async () => true },
      logger: { log: () => undefined },
      clearance,
    });
    const response = await router.complete(
      { userId: 'u1', locale: 'nl-BE' },
      { messages: [{ role: 'user', content: 'x' }] },
    );
    expect(response).toMatchObject({ provider: 'mistral', region: 'non-eu', leftEu: true });
    expect(rec.calls[0]?.url).toBe('https://mistral.example.test/v1/chat/completions');
    expect(rec.calls[0]?.headers.authorization).toBe('Bearer test-key-not-real');
    expect(rec.calls[0]?.body).toMatchObject({ temperature: 0, random_seed: config.seed });
  });

  it('passes the anthropic promptCache setting to the adapter', async () => {
    const system = 'Splits de routine in stappen. '.repeat(100);
    const send = async (promptCache?: { enabled: boolean; ttl: '5m' | '1h' }) => {
      const data = example();
      data.selfHosted = { ...(data.selfHosted as object), enabled: false };
      data.fallbacks = [
        {
          id: 'anthropic',
          enabled: true,
          region: 'non-eu',
          authEnv: 'PICTO_ANTHROPIC_API_KEY',
          models: { 'nl-BE': 'claude-sonnet-5-5' },
          ...(promptCache && { promptCache }),
        },
      ];
      const config = parseProvidersConfig(data);
      const rec = recordedFetch({
        body: { model: 'claude-sonnet-5-5', content: [{ type: 'text', text: '{}' }] },
      });
      const [provider] = createProvidersFromConfig(config, {
        env: { PICTO_ANTHROPIC_API_KEY: 'test-key-not-real' },
        fetch: rec.fetch,
        resolve,
      });
      await provider?.complete({
        model: 'claude-sonnet-5-5',
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: 'x' },
        ],
      });
      return (rec.calls[0]?.body as { system: unknown }).system;
    };
    // Default: on with 5m. Disabled: today's plain string. 1h: the 1h marker.
    expect(await send()).toEqual([
      { type: 'text', text: system, cache_control: { type: 'ephemeral' } },
    ]);
    expect(await send({ enabled: false, ttl: '5m' })).toBe(system);
    expect(await send({ enabled: true, ttl: '1h' })).toEqual([
      { type: 'text', text: system, cache_control: { type: 'ephemeral', ttl: '1h' } },
    ]);
  });
});
