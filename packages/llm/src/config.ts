import { isAllowedHostedHost } from './adapters/endpoints.js';
import type { PromptCacheConfig } from './adapters/prompt-cache.js';
import { isCloudModel } from './adapters/self-hosted.js';
import { LlmConfigError } from './errors.js';
import type { QuotaLimit } from './quota.js';
import { PROVIDER_IDS, type ProviderId, type Region } from './types.js';

// Providers configuration (llm-harness-spec section 4, config/providers.example.json).
// Validated once at startup. It holds no secrets: a hosted fallback names the environment
// variable with its API key (`authEnv`, S-13), and any credential-like key here is refused.

export interface ProviderEntry {
  id: ProviderId;
  enabled: boolean;
  region: Region;
  /**
   * Model ID per locale. A locale without an entry is not enabled on this provider
   * (C5: a language is switched on per provider only when its evals pass).
   */
  models: Record<string, string>;
}

export interface SelfHostedEntry extends ProviderEntry {
  id: 'self-hosted';
  /** OpenAI-compatible base URL including `/v1`. */
  baseUrl: string;
  timeoutMs: number;
  /**
   * `false` asks the server to skip a reasoning model's thinking (QA1-3, ADR-0086). Absent or
   * `true`: the server's default, and the request carries no reasoning field.
   */
  thinking?: boolean;
}

/** A hosted fallback (S-13). Its API key lives only in the environment variable `authEnv`. */
export interface FallbackEntry extends ProviderEntry {
  /** Name of the environment variable with the API key; required when enabled. */
  authEnv?: string;
  /** Overrides the adapter's public https endpoint. */
  baseUrl?: string;
  timeoutMs?: number;
  /**
   * Prompt caching, anthropic entries only (refused on others). Absent: enabled, 5 minute
   * TTL (llm-harness-spec section 6).
   */
  promptCache?: PromptCacheConfig;
}

export interface ProvidersConfig {
  /** Fixed seed sent to providers that support one (LLM-07). */
  seed: number;
  /** Per-user quota (MON-03). Values are placeholders until S11-1 is decided. */
  quota: { llm: QuotaLimit };
  /** Always tried first (LLM-02). */
  selfHosted: SelfHostedEntry;
  /** Tried in this order after self-hosted. */
  fallbacks: FallbackEntry[];
}

/**
 * What the provider gate cleared for one loaded providers config (S-13 review, PRV-04):
 * `checkLoadedProviderGate` in packages/config, and its copy that apps/api runs at boot.
 * Plain strings, so the gate result passes in as is (packages/config is not a dependency).
 */
export interface ProviderGateClearance {
  /** Enabled hosted fallbacks with a complete register row and recorded fixtures. */
  readonly cleared: readonly string[];
  /** Exact endpoint hosts written on each provider's register row, by provider ID. */
  readonly hosts: Readonly<Record<string, readonly string[]>>;
}

/** A variable name only. A key pasted here fails this and is never echoed in the problem. */
const AUTH_ENV = /^PICTO_[A-Z0-9_]+$/;

/** Timeouts are clamped to this range at config load (S-13 review). */
export const MIN_TIMEOUT_MS = 1_000;
export const MAX_TIMEOUT_MS = 120_000;
const clampTimeout = (ms: number) => Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, ms));

/**
 * Values that look like an API key: `sk-`, `pk-` and `rk-` style keys (OpenAI, OpenRouter,
 * Anthropic), Google `AIza` keys, a bearer token, or a run of 32 or more letters and digits
 * (Mistral). Checked on model IDs and base URLs; problems never echo the value.
 */
const LOOKS_LIKE_KEY =
  /(?:^|[^a-z0-9])(?:sk|pk|rk)-[a-z0-9_-]{8,}|aiza[0-9a-z_-]{20,}|\bbearer\b|[a-z0-9]{32,}/i;
const looksLikeKey = (value: string) => LOOKS_LIKE_KEY.test(value);

/**
 * The shape of a model ID. The router logs the configured ID, so nothing else gets in. At
 * most 120 characters, the `provenance.modelId` limit of routine.schema.json, so a configured
 * model can always be recorded on a routine.
 */
const MODEL_ID = /^[A-Za-z0-9._:/@+-]{1,120}$/;

export interface ParseProvidersOptions {
  /**
   * Exact endpoint hosts written on each provider's register row (the gate's `hosts`). A
   * hosted fallback's base URL must use its adapter's default host or one of its own hosts.
   */
  registerHosts?: Readonly<Record<string, readonly string[]>>;
}

function parseFallbackSettings(
  raw: Obj,
  entry: ProviderEntry,
  path: string,
  problems: string[],
  registerHosts: readonly string[] | undefined,
) {
  const settings: Pick<FallbackEntry, 'authEnv' | 'baseUrl' | 'timeoutMs' | 'promptCache'> = {};
  if (raw.authEnv === undefined) {
    if (entry.enabled) problems.push(`${path}.authEnv: required when enabled`);
  } else if (typeof raw.authEnv !== 'string' || !AUTH_ENV.test(raw.authEnv)) {
    problems.push(`${path}.authEnv: must name a PICTO_ environment variable (A-Z, 0-9, _)`);
  } else {
    settings.authEnv = raw.authEnv;
  }
  if (raw.baseUrl !== undefined) {
    const url = typeof raw.baseUrl === 'string' ? URL.parse(raw.baseUrl) : null;
    if (
      !url ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      problems.push(
        `${path}.baseUrl: must be an https URL without user info, query string or fragment`,
      );
    } else if (looksLikeKey(url.href)) {
      problems.push(`${path}.baseUrl: looks like a credential; not allowed here`);
    } else if (entry.id !== 'self-hosted' && !isAllowedHostedHost(entry.id, url, registerHosts)) {
      problems.push(
        `${path}.baseUrl: host is not the adapter default and not on its processor register row`,
      );
    } else {
      settings.baseUrl = url.href;
    }
  }
  if (raw.timeoutMs !== undefined) {
    if (!positiveInt(raw.timeoutMs)) problems.push(`${path}.timeoutMs: must be a positive integer`);
    else settings.timeoutMs = clampTimeout(raw.timeoutMs);
  }
  if (raw.promptCache !== undefined) {
    const cache = raw.promptCache;
    if (entry.id !== 'anthropic') {
      problems.push(`${path}.promptCache: only supported on the anthropic fallback`);
    } else if (
      !isObj(cache) ||
      typeof cache.enabled !== 'boolean' ||
      (cache.ttl !== '5m' && cache.ttl !== '1h') ||
      Object.keys(cache).some((k) => k !== 'enabled' && k !== 'ttl')
    ) {
      problems.push(`${path}.promptCache: must be { enabled: true or false, ttl: "5m" or "1h" }`);
    } else {
      settings.promptCache = { enabled: cache.enabled, ttl: cache.ttl };
    }
  }
  return settings;
}

const CREDENTIAL_KEY = /key|secret|token|password|credential|bearer/i;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function findCredentials(value: unknown, path: string, problems: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => findCredentials(v, `${path}[${i}]`, problems));
  } else if (isObj(value)) {
    for (const [k, v] of Object.entries(value)) {
      const p = path ? `${path}.${k}` : k;
      if (CREDENTIAL_KEY.test(k)) {
        problems.push(`${p}: credentials are not allowed in the providers config`);
      } else {
        findCredentials(v, p, problems);
      }
    }
  }
}

const positiveInt = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;

function parseEntry(raw: unknown, path: string, problems: string[]): ProviderEntry | undefined {
  if (!isObj(raw)) {
    problems.push(`${path}: must be an object`);
    return undefined;
  }
  const id = raw.id;
  if (typeof id !== 'string' || !(PROVIDER_IDS as readonly string[]).includes(id)) {
    problems.push(`${path}.id: unknown provider "${String(id)}"`);
    return undefined;
  }
  if (typeof raw.enabled !== 'boolean') problems.push(`${path}.enabled: must be true or false`);
  if (raw.region !== 'eu' && raw.region !== 'non-eu') {
    problems.push(`${path}.region: must be "eu" or "non-eu"`);
  }
  const models: Record<string, string> = {};
  if (!isObj(raw.models)) {
    problems.push(`${path}.models: must be an object of locale to model ID`);
  } else {
    for (const [locale, model] of Object.entries(raw.models)) {
      if (typeof model !== 'string' || model.trim() === '') {
        problems.push(`${path}.models.${locale}: must be a non-empty string`);
      } else if (looksLikeKey(model)) {
        problems.push(`${path}.models.${locale}: looks like a credential; not allowed here`);
      } else if (!MODEL_ID.test(model)) {
        problems.push(
          `${path}.models.${locale}: must be a model ID (letters, digits and . _ : / @ + -)`,
        );
      } else {
        models[locale] = model;
      }
    }
  }
  return {
    id: id as ProviderId,
    enabled: raw.enabled === true,
    region: raw.region === 'eu' ? 'eu' : 'non-eu',
    models,
  };
}

/** Validates the providers config at the boundary. Throws `LlmConfigError` listing every problem. */
export function parseProvidersConfig(
  data: unknown,
  options: ParseProvidersOptions = {},
): ProvidersConfig {
  const problems: string[] = [];
  if (!isObj(data)) throw new LlmConfigError(['config: must be an object']);
  findCredentials(data, '', problems);

  if (!Number.isInteger(data.seed)) problems.push('seed: must be an integer');

  const quota = isObj(data.quota) && isObj(data.quota.llm) ? data.quota.llm : undefined;
  if (!quota || !positiveInt(quota.max) || !positiveInt(quota.windowMs)) {
    problems.push('quota.llm: needs positive integers max and windowMs');
  }

  const rawSelf = data.selfHosted;
  let selfBaseUrl: string | undefined;
  const self = parseEntry(
    isObj(rawSelf) ? { ...rawSelf, id: 'self-hosted' } : rawSelf,
    'selfHosted',
    problems,
  );
  if (isObj(rawSelf)) {
    const url = typeof rawSelf.baseUrl === 'string' ? URL.parse(rawSelf.baseUrl) : null;
    if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
      problems.push('selfHosted.baseUrl: must be an http(s) URL');
    } else if (url.username || url.password || url.search || url.hash) {
      problems.push('selfHosted.baseUrl: must not carry user info, a query string or a fragment');
    } else if (looksLikeKey(url.href)) {
      problems.push('selfHosted.baseUrl: looks like a credential; not allowed here');
    } else {
      selfBaseUrl = url.href;
    }
    for (const [locale, model] of Object.entries(self?.models ?? {})) {
      if (isCloudModel(model)) {
        problems.push(`selfHosted.models.${locale}: cloud models are not allowed on self-hosted`);
      }
    }
    if (!positiveInt(rawSelf.timeoutMs))
      problems.push('selfHosted.timeoutMs: must be a positive integer');
    if (rawSelf.thinking !== undefined && typeof rawSelf.thinking !== 'boolean')
      problems.push('selfHosted.thinking: must be true or false');
  }

  const fallbacks: FallbackEntry[] = [];
  if (!Array.isArray(data.fallbacks)) {
    problems.push('fallbacks: must be an array');
  } else {
    const seen = new Set<string>();
    data.fallbacks.forEach((raw: unknown, i) => {
      const path = `fallbacks[${i}]`;
      if (isObj(raw) && raw.id === 'self-hosted') {
        problems.push(`${path}.id: self-hosted is always tried first and cannot be a fallback`);
        return;
      }
      const entry = parseEntry(raw, path, problems);
      if (!entry) return;
      if (seen.has(entry.id)) {
        problems.push(`${path}.id: duplicate provider "${entry.id}"`);
        return;
      }
      seen.add(entry.id);
      const hosts = options.registerHosts?.[entry.id];
      fallbacks.push({
        ...entry,
        ...parseFallbackSettings(raw as Obj, entry, path, problems, hosts),
      });
    });
  }

  if (problems.length > 0 || !self || !isObj(rawSelf) || !quota || selfBaseUrl === undefined) {
    throw new LlmConfigError(problems);
  }
  return {
    seed: data.seed as number,
    quota: { llm: { max: quota.max as number, windowMs: quota.windowMs as number } },
    selfHosted: {
      ...self,
      id: 'self-hosted',
      baseUrl: selfBaseUrl,
      timeoutMs: clampTimeout(rawSelf.timeoutMs as number),
      ...(typeof rawSelf.thinking === 'boolean' && { thinking: rawSelf.thinking }),
    },
    fallbacks,
  };
}
