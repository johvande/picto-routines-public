import dns from 'node:dns';
import https from 'node:https';
import { isIP } from 'node:net';
import { LlmConfigError, LlmProviderError } from '../errors.js';
import { PROVIDER_IDS, type ProviderId, type Region } from '../types.js';
import { HOSTED_BASE_URLS, isAllowedHostedHost, type HostedId } from './endpoints.js';
import {
  isHostedAddressAllowed,
  unbracket,
  type HostResolver,
  type ResolvedAddress,
} from './address.js';
import type { PromptCacheConfig } from './prompt-cache.js';
import regions from './regions.json' with { type: 'json' };

// Shared HTTP plumbing for the hosted adapters (S-13). Errors carry a code and an HTTP
// status only. Response bodies are discarded unread on HTTP errors, and errors keep no
// `cause`, because a fetch error can quote the request (headers with the API key, or the
// prompt). Redirects are refused so the key never follows one to another host. Review
// fixes: the base URL host is pinned to the adapter default or its register row, the host
// is resolved on every call and must be public, the connection goes to the checked address,
// and answers are capped at MAX_RESPONSE_BYTES.

/** Region each adapter declares, from regions.json (one source of truth, S21-9). */
export const ADAPTER_REGIONS: Readonly<Record<ProviderId, Region>> = Object.fromEntries(
  PROVIDER_IDS.map((id) => [id, regions[id] === 'eu' ? 'eu' : 'non-eu']),
) as Record<ProviderId, Region>;

/** The router's rule: a provider is non-EU when its config or its adapter says so. */
export const effectiveRegion = (config: Region, adapter: Region): Region =>
  config === 'non-eu' || adapter === 'non-eu' ? 'non-eu' : 'eu';

export const DEFAULT_HOSTED_TIMEOUT_MS = 30_000;

/** Options every hosted adapter takes. The key itself is never an option, only its variable. */
export interface HostedOptions {
  /** Name of the environment variable holding the API key, for example PICTO_OPENAI_API_KEY. */
  authEnv: string;
  /**
   * A parent's own API key (bring your own key, ADR-0089), used instead of `authEnv`. Held in
   * memory for one request only; never logged and never put in an error.
   */
  apiKey?: string;
  /**
   * Overrides the provider's public endpoint. Its host must be the adapter default or one of
   * `registerHosts`; anything else is refused at creation (S-13 review).
   */
  baseUrl?: string;
  /** Exact hosts written on this provider's processor register row (the gate's `hosts`). */
  registerHosts?: readonly string[];
  timeoutMs?: number;
  /**
   * Provider prompt caching. Only the anthropic adapter reads it; the config refuses it on
   * other entries. Absent: enabled with the 5 minute TTL (prompt-cache.ts).
   */
  promptCache?: PromptCacheConfig;
  /** Read at call time. Defaults to process.env. */
  env?: Record<string, string | undefined>;
  /**
   * Test seam. Without it, requests go over node:https pinned to the checked address; with
   * it, through this fetch to the URL as given (after the same address check).
   */
  fetch?: typeof fetch;
  /** Injected in tests. Defaults to the system resolver, looked up at call time. */
  resolve?: HostResolver;
}

/**
 * The adapter's base URL without trailing slashes. Throws `LlmConfigError` unless it is https
 * on the adapter's default host or on a host of its own register row. Never echoes the URL.
 */
export function hostedBaseUrl(id: HostedId, options: HostedOptions): string {
  const url = URL.parse(options.baseUrl ?? HOSTED_BASE_URLS[id]);
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !isAllowedHostedHost(id, url, options.registerHosts)
  ) {
    throw new LlmConfigError([
      `${id}: base URL must be https on the adapter default host or a host on its processor register row`,
    ]);
  }
  return url.href.replace(/\/+$/, '');
}

/** The call options every hosted adapter passes on to postJson. */
export const transportOptions = (options: HostedOptions) => ({
  ...(options.fetch && { fetch: options.fetch }),
  ...(options.resolve && { resolve: options.resolve }),
});

/** Reads the API key at call time. Missing key: `refused`, so nothing is sent. */
export function readApiKey(
  provider: ProviderId,
  authEnv: string,
  env: Record<string, string | undefined> = process.env,
  apiKey?: string,
): string {
  const key = apiKey !== undefined ? apiKey.trim() : env[authEnv]?.trim();
  if (!key) throw new LlmProviderError(provider, 'refused');
  return key;
}

export interface PostJsonOptions {
  provider: ProviderId;
  url: string;
  headers: Record<string, string>;
  body: unknown;
  timeoutMs: number;
  signal?: AbortSignal;
  /**
   * Test seam: when set, the request goes through this fetch to the URL as given, after the
   * same address check. Without it the request is pinned to the checked address.
   */
  fetch?: typeof fetch;
  /** Injected in tests. Defaults to the system resolver (`dns.lookup`, all addresses). */
  resolve?: HostResolver;
}

/** Hosted answers larger than this are refused as bad-response (S-13 review). */
export const MAX_RESPONSE_BYTES = 1024 * 1024;

class BodyTooLargeError extends Error {}

interface TransportResponse {
  status: number;
  /** The body as text, at most `MAX_RESPONSE_BYTES`; throws BodyTooLargeError beyond it. */
  text(): Promise<string>;
  /** Drops the body unread. */
  discard(): Promise<void>;
}

/** Looked up through the module object at call time, so the test guard can block it. */
const systemResolver: HostResolver = (hostname) =>
  dns.promises.lookup(hostname, { all: true, family: 0, order: 'verbatim' });

/** Reads a web stream up to the limit. */
async function readCapped(body: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const declaredTooLarge = (length: string | null | undefined) =>
  length !== null && length !== undefined && Number(length) > MAX_RESPONSE_BYTES;

/** The test seam: fetch with redirects refused, to the URL as given. */
async function viaFetch(
  doFetch: typeof fetch,
  url: URL,
  init: { headers: Record<string, string>; body: string; signal: AbortSignal },
): Promise<TransportResponse> {
  const response = await doFetch(url.href, { method: 'POST', ...init, redirect: 'error' });
  return {
    status: response.status,
    async text() {
      if (declaredTooLarge(response.headers.get('content-length'))) {
        await response.body?.cancel().catch(() => undefined);
        throw new BodyTooLargeError();
      }
      return readCapped(response.body);
    },
    async discard() {
      await response.body?.cancel().catch(() => undefined);
    },
  };
}

/**
 * node:https POST that connects to `address` itself, so no second DNS lookup can swap the
 * address between the check and the connect (DNS rebinding); same approach as the S-09
 * embedder. The Host header and the TLS server name (SNI and certificate check) keep the
 * configured host. No agent, so no proxy from the environment; redirects are never followed.
 */
const viaPinnedHttps = (
  url: URL,
  address: string,
  init: { headers: Record<string, string>; body: string; signal: AbortSignal },
): Promise<TransportResponse> =>
  new Promise((resolve, reject) => {
    const host = unbracket(url.hostname);
    const request = https.request(
      {
        hostname: address,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          ...init.headers,
          host: url.host,
          'content-length': Buffer.byteLength(init.body),
        },
        ...(!isIP(host) && { servername: host }),
        agent: false,
        signal: init.signal,
      },
      (response) => {
        response.on('error', () => undefined);
        resolve({
          status: response.statusCode ?? 0,
          async text() {
            if (declaredTooLarge(response.headers['content-length'])) {
              response.destroy();
              throw new BodyTooLargeError();
            }
            const chunks: Buffer[] = [];
            let size = 0;
            for await (const chunk of response) {
              size += (chunk as Buffer).byteLength;
              if (size > MAX_RESPONSE_BYTES) {
                response.destroy();
                throw new BodyTooLargeError();
              }
              chunks.push(chunk as Buffer);
            }
            return Buffer.concat(chunks).toString('utf8');
          },
          async discard() {
            response.destroy();
          },
        });
      },
    );
    request.on('error', reject);
    request.end(init.body);
  });

/** Rejects with the signal's reason when it aborts first. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * The address to connect to. A literal IP is checked as is; a name is resolved now and every
 * address must be public. Anything else, a resolver error included, refuses (fail closed).
 */
async function checkedAddress(
  host: string,
  resolve: HostResolver,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (isIP(host)) return isHostedAddressAllowed(host) ? host : undefined;
  let addresses: ResolvedAddress[];
  try {
    addresses = await untilAborted(
      Promise.resolve().then(() => resolve(host)),
      signal,
    );
  } catch {
    return undefined;
  }
  const [first] = addresses;
  if (!first || !addresses.every((a) => isHostedAddressAllowed(a.address))) return undefined;
  return first.address;
}

/**
 * POSTs JSON and returns the parsed response body, or throws `LlmProviderError`. Code
 * `refused` means nothing was sent: a bad time limit, a host that does not resolve, or one
 * that resolves to a loopback, private, link-local, unspecified, multicast, reserved or
 * IPv4-mapped address.
 */
export async function postJson(options: PostJsonOptions): Promise<unknown> {
  const fail = (code: LlmProviderError['code'], status?: number) =>
    new LlmProviderError(options.provider, code, status === undefined ? {} : { status });

  let timeout: AbortSignal;
  try {
    timeout = AbortSignal.timeout(options.timeoutMs);
  } catch {
    // RangeError: a time limit the timers do not accept. Config load clamps it already.
    throw fail('refused');
  }
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;

  const url = URL.parse(options.url);
  if (!url || url.protocol !== 'https:') throw fail('refused');
  const address = await checkedAddress(
    unbracket(url.hostname),
    options.resolve ?? systemResolver,
    signal,
  );
  if (address === undefined) throw fail('refused');

  const init = {
    headers: { ...options.headers, 'content-type': 'application/json' },
    body: JSON.stringify(options.body),
    signal,
  };
  let response: TransportResponse;
  try {
    response = await untilAborted(
      options.fetch ? viaFetch(options.fetch, url, init) : viaPinnedHttps(url, address, init),
      signal,
    );
  } catch {
    throw fail(timeout.aborted ? 'timeout' : 'unavailable');
  }

  if (response.status < 200 || response.status > 299) {
    // The body may echo the prompt, so it is discarded unread.
    await response.discard().catch(() => undefined);
    throw fail('http-error', response.status);
  }

  try {
    return JSON.parse(await untilAborted(response.text(), signal)) as unknown;
  } catch (error) {
    if (error instanceof BodyTooLargeError) throw fail('bad-response');
    throw fail(timeout.aborted ? 'timeout' : signal.aborted ? 'unavailable' : 'bad-response');
  }
}

/** Finite numbers only; anything else is reported as unknown. */
export const tokenCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Joins the system messages; hosted APIs that take one system prompt get this. */
export const systemText = (messages: { role: string; content: string }[]): string | undefined => {
  const text = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  return text === '' ? undefined : text;
};
