// S21-9: the provider list the API shows uses the same region rule as the router, from the
// same adapter regions file. For every provider and both config regions, the region the API
// lists equals the region the router reports for a call to that provider. The router gets
// fakes carrying the real adapters' declared regions (no network, no keys). Lives here for the
// reason given in opt-in-reader.integration.test.ts (S05-11).
import { describe, expect, it } from 'vitest';
import { providerListFrom } from '../../../apps/api/src/modules/llm/index.js';
import { createProvidersFromConfig } from './adapters/from-config.js';
import { parseProvidersConfig } from './config.js';
import { createInMemoryQuotaStore } from './quota.js';
import { createLlmRouter } from './router.js';
import { createFakeProvider } from './testing/fake-provider.js';
import { PROVIDER_IDS, type ProviderId, type Region } from './types.js';

const DAY = 86_400_000;

function rawConfig(id: ProviderId, region: Region) {
  const hosted = PROVIDER_IDS.filter((p) => p !== 'self-hosted').map((p) => ({
    id: p,
    enabled: p === id,
    region: p === id ? region : 'non-eu',
    authEnv: `PICTO_${p.toUpperCase()}_API_KEY`,
    models: p === id ? { 'nl-BE': 'placeholder' } : {},
  }));
  return {
    seed: 42,
    quota: { llm: { max: 100, windowMs: DAY } },
    selfHosted: {
      enabled: id === 'self-hosted',
      region: id === 'self-hosted' ? region : 'eu',
      baseUrl: 'http://127.0.0.1:51434/v1',
      timeoutMs: 1000,
      models: id === 'self-hosted' ? { 'nl-BE': 'placeholder' } : {},
    },
    fallbacks: hosted,
  };
}

const cases = PROVIDER_IDS.flatMap((id) =>
  (['eu', 'non-eu'] as const).map((r) => [id, r] as const),
);

describe('API provider list and router agree on regions (S21-9)', () => {
  it.each(cases)('%s with config region %s', async (id, configRegion) => {
    const raw = rawConfig(id, configRegion);
    const config = parseProvidersConfig(raw);
    const real = createProvidersFromConfig(config, { env: {} });
    const providers = real.map((p) => createFakeProvider({ id: p.id, region: p.region }));
    const router = createLlmRouter({
      config,
      providers,
      quota: createInMemoryQuotaStore({ limits: config.quota }),
      optIns: { nonEuAllowed: async () => true },
      logger: { log: () => undefined },
      clearance: { cleared: id === 'self-hosted' ? [] : [id], hosts: {} },
    });
    const routed = await router.complete(
      { userId: 'u1', locale: 'nl-BE' },
      { messages: [{ role: 'user', content: 'x' }] },
    );
    expect(routed.provider).toBe(id);

    const listed = providerListFrom(raw).find((p) => p.id === id);
    expect(listed?.region).toBe(routed.region);
  });

  // S-13 review: a self-hosted URL on a public host is non-EU for both.
  it.each([
    ['https://api.openai.com/v1', 'non-eu'],
    ['http://ollama:11434/v1', 'eu'],
  ])('self-hosted at %s', async (baseUrl, expected) => {
    const raw = rawConfig('self-hosted', 'eu');
    raw.selfHosted.baseUrl = baseUrl;
    const config = parseProvidersConfig(raw);
    const [real] = createProvidersFromConfig(config, { env: {} });
    expect(real?.region).toBe(expected);
    const router = createLlmRouter({
      config,
      providers: [createFakeProvider({ id: 'self-hosted', region: real?.region ?? 'non-eu' })],
      quota: createInMemoryQuotaStore({ limits: config.quota }),
      optIns: { nonEuAllowed: async () => true },
      logger: { log: () => undefined },
    });
    const routed = await router.complete(
      { userId: 'u1', locale: 'nl-BE' },
      { messages: [{ role: 'user', content: 'x' }] },
    );
    expect(providerListFrom(raw)[0]?.region).toBe(routed.region);
    expect(routed.region).toBe(expected);
  });
});
