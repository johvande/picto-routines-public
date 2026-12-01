import { effectiveRegion } from './adapters/hosted-http.js';
import type { ProviderEntry, ProviderGateClearance, ProvidersConfig } from './config.js';
import {
  LlmAbortedError,
  LlmConfigError,
  LlmNoEligibleProviderError,
  LlmProviderError,
  LlmQuotaExceededError,
  LlmUnavailableError,
  type ProviderErrorCode,
} from './errors.js';
import type { LlmLogger, SkipReason } from './logging.js';
import type { QuotaStore } from './quota.js';
import type {
  ChatMessage,
  LlmProvider,
  LlmResponse,
  ProviderId,
  Region,
  ResponseSchema,
} from './types.js';

// EU-first router (LLM-02, LLM-05, PRV-04, MON-03). Order: self-hosted, then fallbacks in
// configured order. A provider is skipped when it is disabled, has no model for the locale,
// or processes outside the EU and the user has not opted in. One quota unit is consumed
// before every provider call, fallbacks included, and refunded when the adapter stopped
// before sending. An enabled hosted fallback needs the provider gate's clearance (S-13).
// The non-EU opt-in is read live from the injected reader (S-21), never from the caller:
// at most once per call, only when a non-EU provider is next in line, and never kept
// between calls, so a revoked opt-in holds from the next call on. A failed read, or one that
// takes longer than the read timeout, counts as no opt-in (fail closed).

export interface RouteContext {
  /** Used for the quota and the opt-in read only; never logged. */
  userId: string;
  locale: string;
}

/** Live source of the per-account non-EU opt-in (PRV-04); the accounts module implements it. */
export interface NonEuOptInReader {
  /** True only while the account's opt-in to providers outside the EU is on. */
  nonEuAllowed(userId: string): Promise<boolean>;
}

/** What callers send. The router picks model, temperature and seed per provider. */
/**
 * A parent's own provider (bring your own key, ADR-0089): an adapter built with the parent's
 * key and the model they chose. Tried before the configured providers, under the same rules:
 * the stricter region wins, a non-EU provider needs the opt-in, one quota unit per call.
 */
export interface PersonalProvider {
  provider: LlmProvider;
  model: string;
}

/** Live source of a parent's own provider; the accounts module implements it. */
export interface PersonalProviderReader {
  /** The parent's own provider while it is switched on, else null. Never cached. */
  personalProvider(userId: string): Promise<PersonalProvider | null>;
}

export interface RouterRequest {
  messages: ChatMessage[];
  responseSchema?: ResponseSchema;
  maxTokens?: number;
  /** See `LlmRequest.fewShotMessages`. */
  fewShotMessages?: number;
  /**
   * The caller's cancellation (S11-10). Passed to every adapter; once it aborts, no further
   * provider is tried and the call rejects with LlmAbortedError.
   */
  signal?: AbortSignal;
}

export interface RoutedResponse extends LlmResponse {
  provider: ProviderId;
  /** The configured model ID that was called; use this, not `model`, for provenance and cache keys. */
  modelId: string;
  region: Region;
  /** True when a non-EU provider handled the request; feeds `provenance.leftEu`. */
  leftEu: boolean;
}

export interface LlmRouter {
  complete(ctx: RouteContext, request: RouterRequest): Promise<RoutedResponse>;
  /**
   * True while the parent's own provider is switched on (ADR-0089). The harness then skips
   * its cache, so an earlier answer of the default model is not served instead.
   */
  usesPersonalProvider?(userId: string): Promise<boolean>;
}

/** Default time limit for the opt-in read; a slower read counts as no opt-in. */
export const NON_EU_OPT_IN_READ_TIMEOUT_MS = 2000;

export interface LlmRouterOptions {
  config: ProvidersConfig;
  /** Adapter instances, in any order. Order comes from the config. */
  providers: LlmProvider[];
  quota: QuotaStore;
  /** Read on every call that reaches a non-EU provider. */
  optIns: NonEuOptInReader;
  /** Time limit for one opt-in read (default NON_EU_OPT_IN_READ_TIMEOUT_MS). */
  optInReadTimeoutMs?: number;
  logger: LlmLogger;
  /** Clock for latency, injectable in tests. */
  now?: () => number;
  /**
   * The provider gate's result for this config. Every enabled hosted fallback must be in
   * `cleared`; without a gate result no hosted fallback may run (fail closed).
   */
  clearance?: ProviderGateClearance;
  /**
   * A parent's own provider (ADR-0089). Read once per call with the opt-in read timeout; a
   * failed or slow read counts as none, so the call takes the configured route.
   */
  personal?: PersonalProviderReader;
}

/**
 * True when the adapter stopped before sending anything: its own `refused`, or a config
 * error at call time. Such an attempt leaves no data outside the EU and costs no quota.
 */
const notSent = (error: unknown): boolean =>
  error instanceof LlmConfigError ||
  (error instanceof LlmProviderError && error.code === 'refused');

/** A provider and model the router may call for a locale. */
export interface RouteTarget {
  provider: ProviderId;
  model: string;
  /** The self-hosted thinking setting when one is configured; part of the cache key. */
  thinking?: boolean;
}

/**
 * Enabled entries with a model for the locale, in routing order (self-hosted first). The
 * harness cache looks entries up in this order (S-12). Opt-in and failures are not applied:
 * this lists what the config allows, not what the next call will use.
 */
export function routeTargets(config: ProvidersConfig, locale: string): RouteTarget[] {
  const targets: RouteTarget[] = [];
  for (const entry of [config.selfHosted, ...config.fallbacks]) {
    const model = entry.models[locale];
    if (!entry.enabled || model === undefined) continue;
    const thinking = entry === config.selfHosted ? config.selfHosted.thinking : undefined;
    targets.push({ provider: entry.id, model, ...(thinking !== undefined && { thinking }) });
  }
  return targets;
}

export function createLlmRouter(options: LlmRouterOptions): LlmRouter {
  const { config, quota, optIns, logger } = options;
  const now = options.now ?? (() => performance.now());
  const readTimeoutMs = options.optInReadTimeoutMs ?? NON_EU_OPT_IN_READ_TIMEOUT_MS;

  const registry = new Map<ProviderId, LlmProvider>();
  const problems: string[] = [];
  for (const provider of options.providers) {
    if (registry.has(provider.id)) problems.push(`two adapters registered for ${provider.id}`);
    registry.set(provider.id, provider);
  }
  const entries: ProviderEntry[] = [config.selfHosted, ...config.fallbacks];
  for (const entry of entries) {
    if (entry.enabled && !registry.has(entry.id)) {
      problems.push(`${entry.id} is enabled but has no adapter`);
    }
  }
  const cleared = new Set(options.clearance?.cleared ?? []);
  for (const entry of config.fallbacks) {
    if (entry.enabled && !cleared.has(entry.id)) {
      problems.push(`${entry.id} is enabled but the provider gate did not clear it`);
    }
  }
  if (problems.length > 0) throw new LlmConfigError(problems);

  /** The parent's own provider, or null when there is none or it cannot be read in time. */
  const readPersonal = (userId: string): Promise<PersonalProvider | null> => {
    const reader = options.personal;
    if (!reader) return Promise.resolve(null);
    return new Promise((settle) => {
      const timer = setTimeout(() => settle(null), readTimeoutMs);
      Promise.resolve()
        .then(() => reader.personalProvider(userId))
        .then(
          (own) => own ?? null,
          () => null,
        )
        .then((own) => {
          clearTimeout(timer);
          settle(own);
        });
    });
  };

  async function complete(ctx: RouteContext, request: RouterRequest): Promise<RoutedResponse> {
    const attempts: { provider: ProviderId; code: ProviderErrorCode }[] = [];
    // Set once a non-EU provider may have received the request, even if it then failed.
    let leftEu = false;
    const skip = (provider: ProviderId, reason: SkipReason) =>
      logger.log({ event: 'llm.route.skip', provider, reason });
    // This call's answer, read when first needed. Local to the call by design. Started from
    // a resolved promise, so a reader that throws instead of rejecting also fails closed.
    // A read that does not answer within the time limit counts as unavailable; a late
    // answer is ignored.
    let nonEu: Promise<'allowed' | 'refused' | 'unavailable'> | undefined;
    const readNonEu = () =>
      (nonEu ??= new Promise((settle) => {
        const timer = setTimeout(() => settle('unavailable'), readTimeoutMs);
        Promise.resolve()
          .then(() => optIns.nonEuAllowed(ctx.userId))
          .then(
            (allowed) => (allowed === true ? 'allowed' : 'refused'),
            () => 'unavailable' as const,
          )
          .then((answer) => {
            clearTimeout(timer);
            settle(answer);
          });
      }));

    const { signal } = request;
    // The parent's own provider first (ADR-0089), for every locale: the parent chose it.
    const own = await readPersonal(ctx.userId);
    const candidates: { entry: ProviderEntry; provider: LlmProvider | undefined }[] = [
      ...(own
        ? [
            {
              entry: {
                id: own.provider.id,
                enabled: true,
                region: own.provider.region,
                models: { [ctx.locale]: own.model },
              },
              provider: own.provider,
            },
          ]
        : []),
      ...entries.map((entry) => ({ entry, provider: registry.get(entry.id) })),
    ];
    for (const { entry, provider } of candidates) {
      if (signal?.aborted) throw new LlmAbortedError(leftEu);
      if (!entry.enabled || !provider) {
        skip(entry.id, 'disabled');
        continue;
      }
      const model = entry.models[ctx.locale];
      if (model === undefined) {
        skip(entry.id, 'locale-not-enabled');
        continue;
      }
      // The stricter of adapter and config wins, so a config typo cannot open the EU boundary.
      // Same rule as the API provider list (S21-9).
      const region: Region = effectiveRegion(entry.region, provider.region);
      if (region === 'non-eu') {
        const optIn = await readNonEu();
        if (optIn !== 'allowed') {
          skip(entry.id, optIn === 'refused' ? 'non-eu-no-opt-in' : 'non-eu-opt-in-unavailable');
          continue;
        }
      }

      // The opt-in read may have taken a while: check again before a unit is spent.
      if (signal?.aborted) throw new LlmAbortedError(leftEu);
      const decision = await quota.consume(ctx.userId, 'llm');
      if (!decision.allowed) throw new LlmQuotaExceededError(decision.resetsAt, leftEu);

      const started = now();
      try {
        const response = await provider.complete(
          {
            model,
            messages: request.messages,
            ...(request.responseSchema && { responseSchema: request.responseSchema }),
            ...(request.maxTokens !== undefined && { maxTokens: request.maxTokens }),
            ...(request.fewShotMessages !== undefined && {
              fewShotMessages: request.fewShotMessages,
            }),
            temperature: 0,
            ...(provider.capabilities.seed && { seed: config.seed }),
          },
          signal ? { signal } : undefined,
        );
        logger.log({
          event: 'llm.call',
          provider: entry.id,
          // The configured ID, not the server's free-form `model` field.
          model,
          latencyMs: Math.round(now() - started),
          promptTokens: response.usage.promptTokens,
          completionTokens: response.usage.completionTokens,
          cacheWriteTokens: response.usage.cacheWriteTokens ?? 0,
          cacheReadTokens: response.usage.cacheReadTokens ?? 0,
          outcome: 'ok',
        });
        if (region === 'non-eu') leftEu = true;
        return { ...response, provider: entry.id, modelId: model, region, leftEu };
      } catch (error) {
        // Only the code is kept: messages and causes of foreign errors may hold content.
        const local = notSent(error);
        const code: ProviderErrorCode = local
          ? 'refused'
          : error instanceof LlmProviderError
            ? error.code
            : 'unavailable';
        if (local) {
          // Nothing was sent: no data left the EU and the unit goes back.
          await quota.refund(ctx.userId, 'llm', decision);
        } else if (region === 'non-eu') {
          leftEu = true;
        }
        logger.log({
          event: 'llm.call',
          provider: entry.id,
          model,
          latencyMs: Math.round(now() - started),
          promptTokens: null,
          completionTokens: null,
          cacheWriteTokens: null,
          cacheReadTokens: null,
          outcome: code,
        });
        attempts.push({ provider: entry.id, code });
      }
    }

    if (signal?.aborted) throw new LlmAbortedError(leftEu);
    if (attempts.length === 0) throw new LlmNoEligibleProviderError();
    throw new LlmUnavailableError(attempts, leftEu);
  }

  return {
    complete,
    usesPersonalProvider: async (userId) => (await readPersonal(userId)) !== null,
  };
}
