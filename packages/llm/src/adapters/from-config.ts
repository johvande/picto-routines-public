import type { ProviderGateClearance, ProvidersConfig } from '../config.js';
import type { LlmProvider, ProviderId } from '../types.js';
import type { HostResolver } from './address.js';
import { createAnthropicProvider } from './anthropic.js';
import { createGeminiProvider } from './gemini.js';
import type { HostedOptions } from './hosted-http.js';
import {
  createMistralProvider,
  createOpenAiProvider,
  createOpenRouterProvider,
  createXaiProvider,
} from './openai-compatible.js';
import { createSelfHostedProvider } from './self-hosted.js';

// Builds the adapter instances for createLlmRouter from a parsed providers config (S-13).
// Only enabled entries get an adapter (S-13 review); the router skips disabled entries
// without one. Keys are not read here; each hosted adapter reads its `authEnv` variable at
// call time. The gate's register hosts decide which base URL hosts the adapters accept and
// which self-hosted host counts as EU.

/** One factory per hosted adapter; also used for a parent's own key (ADR-0089). */
export const HOSTED_ADAPTERS: Record<
  Exclude<ProviderId, 'self-hosted'>,
  (o: HostedOptions) => LlmProvider
> = {
  openrouter: createOpenRouterProvider,
  openai: createOpenAiProvider,
  gemini: createGeminiProvider,
  anthropic: createAnthropicProvider,
  mistral: createMistralProvider,
  xai: createXaiProvider,
};

export interface ProvidersFromConfigOptions {
  /** Where hosted adapters read their keys. Defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** The provider gate's result; its `hosts` go to the adapters. Without it no host is listed. */
  clearance?: ProviderGateClearance;
  /** Injected in tests. */
  fetch?: typeof fetch;
  /** Injected in tests. */
  resolve?: HostResolver;
}

export function createProvidersFromConfig(
  config: ProvidersConfig,
  options: ProvidersFromConfigOptions = {},
): LlmProvider[] {
  const shared = {
    ...(options.fetch && { fetch: options.fetch }),
    ...(options.resolve && { resolve: options.resolve }),
  };
  const hosts = (id: ProviderId) => options.clearance?.hosts[id] ?? [];
  const providers: LlmProvider[] = [];
  if (config.selfHosted.enabled) {
    providers.push(
      createSelfHostedProvider({
        baseUrl: config.selfHosted.baseUrl,
        timeoutMs: config.selfHosted.timeoutMs,
        ...(config.selfHosted.thinking !== undefined && { thinking: config.selfHosted.thinking }),
        euHosts: hosts('self-hosted'),
        ...shared,
      }),
    );
  }
  for (const entry of config.fallbacks) {
    // The config refuses an enabled fallback without authEnv.
    if (!entry.enabled || entry.id === 'self-hosted' || entry.authEnv === undefined) continue;
    providers.push(
      HOSTED_ADAPTERS[entry.id]({
        authEnv: entry.authEnv,
        registerHosts: hosts(entry.id),
        ...(entry.baseUrl !== undefined && { baseUrl: entry.baseUrl }),
        ...(entry.timeoutMs !== undefined && { timeoutMs: entry.timeoutMs }),
        ...(entry.promptCache !== undefined && { promptCache: entry.promptCache }),
        ...(options.env && { env: options.env }),
        ...shared,
      }),
    );
  }
  return providers;
}
