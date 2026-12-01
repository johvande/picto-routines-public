import type { ProvidersConfig } from '../config.js';
import { createStepParser, type StepParser } from '../harness.js';
import { createInMemoryParseCache } from '../cache.js';
import { createInMemoryQuotaStore } from '../quota.js';
import { createLlmRouter, routeTargets } from '../router.js';
import type { LlmProvider } from '../types.js';
import { loadMvpVocabulary } from './vocabulary.js';

// Shared set-up for the Lukas contract test (fake provider) and the live test (dev model):
// self-hosted only, no hosted fallback, no opt-in, gate clearance empty (fail closed).

export async function lukasParser(
  provider: LlmProvider,
  selfHosted: { baseUrl: string; model: string; timeoutMs: number },
): Promise<StepParser> {
  const day = 86_400_000;
  const config: ProvidersConfig = {
    seed: 42,
    quota: { llm: { max: 100, windowMs: day } },
    selfHosted: {
      id: 'self-hosted',
      enabled: true,
      region: 'eu',
      models: { 'nl-BE': selfHosted.model },
      baseUrl: selfHosted.baseUrl,
      timeoutMs: selfHosted.timeoutMs,
    },
    fallbacks: [],
  };
  const router = createLlmRouter({
    config,
    providers: [provider],
    quota: createInMemoryQuotaStore({ limits: { llm: { max: 100, windowMs: day } } }),
    optIns: { nonEuAllowed: async () => false },
    logger: { log: () => undefined },
    clearance: { cleared: [], hosts: {} },
  });
  return createStepParser({
    router,
    targets: (locale) => routeTargets(config, locale),
    cache: createInMemoryParseCache(),
    seed: config.seed,
    vocabulary: await loadMvpVocabulary(),
  });
}
