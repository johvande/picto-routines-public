// The real non-EU opt-in reader of the API accounts module through the real router (S-21,
// PRV-04): a grant lets the next call reach a non-EU provider, a revoke stops the next one.
// Fake providers only, under the no-network guard (vitest.config.ts); no keys, and the
// shipped providers config is not used (all its hosted providers stay disabled).
// The test lives here because the API cannot type-check the packages/llm source (its
// extensionless imports fail under NodeNext, S05-11); importing the API source from here
// works under Bundler resolution. It goes through the accounts module's index.ts, its
// public interface.
import { describe, expect, it } from 'vitest';
import {
  OPT_IN_WORDING_VERSIONS,
  memoryAccountsDatabase,
  nonEuOptInReader,
  optInStore,
  type OptInStore,
} from '../../../apps/api/src/modules/accounts/index.js';
import type { ProvidersConfig } from './config.js';
import { LlmProviderError, LlmUnavailableError } from './errors.js';
import { createInMemoryQuotaStore } from './quota.js';
import { createLlmRouter } from './router.js';
import { createFakeProvider } from './testing/fake-provider.js';

const DAY = 86_400_000;
const messages = [{ role: 'user' as const, content: 'opstaan, plassen' }];
const parent = { userId: 'parent-a', locale: 'nl-BE' };

const config: ProvidersConfig = {
  seed: 42,
  quota: { llm: { max: 100, windowMs: DAY } },
  selfHosted: {
    id: 'self-hosted',
    enabled: true,
    region: 'eu',
    models: { 'nl-BE': 'self-model' },
    baseUrl: 'http://127.0.0.1:51434/v1',
    timeoutMs: 1000,
  },
  fallbacks: [{ id: 'openai', enabled: true, region: 'non-eu', models: { 'nl-BE': 'fake' } }],
};

async function setNonEu(store: OptInStore, granted: boolean) {
  const { revision } = (await store.current(parent.userId))['non-eu-providers'];
  const result = await store.record(parent.userId, {
    optIn: 'non-eu-providers',
    granted,
    wordingVersion: OPT_IN_WORDING_VERSIONS['non-eu-providers'],
    locale: 'nl',
    revision,
  });
  expect(result.status).toBe('recorded');
}

describe('accounts nonEuOptInReader through the real LLM router', () => {
  it('a grant opens the non-EU fallback on the next call, a revoke closes it again', async () => {
    const store = optInStore({ kind: 'memory', db: memoryAccountsDatabase() });
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    const router = createLlmRouter({
      config,
      providers: [self, openai],
      quota: createInMemoryQuotaStore({ limits: { llm: { max: 100, windowMs: DAY } } }),
      optIns: nonEuOptInReader(store),
      logger: { log: () => {} },
      clearance: { cleared: ['openai'], hosts: {} },
    });
    const selfDown = () => self.script(new LlmProviderError('self-hosted', 'unavailable'));

    selfDown();
    await expect(router.complete(parent, { messages })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(openai.calls).toHaveLength(0);

    await setNonEu(store, true);
    selfDown();
    expect(await router.complete(parent, { messages })).toMatchObject({
      provider: 'openai',
      leftEu: true,
    });
    expect(openai.calls).toHaveLength(1);

    await setNonEu(store, false);
    selfDown();
    await expect(router.complete(parent, { messages })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(openai.calls).toHaveLength(1);
  });
});
