import { createInMemoryParseCache, type ParseCache } from '../cache.js';
import type { ProvidersConfig } from '../config.js';
import { createRoutinePatcher, type RoutinePatcher } from '../edit-patch.js';
import type { LoadedPrompt } from '../prompts.js';
import { createInMemoryQuotaStore } from '../quota.js';
import { createLlmRouter, routeTargets } from '../router.js';
import type { LlmProvider } from '../types.js';
import { loadMvpVocabulary } from './vocabulary.js';

// Shared set-up for the edit-patch tests (fake provider) and the live test (dev model), like
// lukas-harness.ts: self-hosted only, no hosted fallback, no opt-in, gate clearance empty.

export async function testPatcher(
  provider: LlmProvider,
  selfHosted: { baseUrl: string; model: string; timeoutMs: number },
  cache: ParseCache = createInMemoryParseCache(),
  prompt?: LoadedPrompt,
): Promise<RoutinePatcher> {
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
  return createRoutinePatcher({
    router,
    targets: (locale) => routeTargets(config, locale),
    cache,
    seed: config.seed,
    vocabulary: await loadMvpVocabulary(),
    ...(prompt && { prompt }),
  });
}
