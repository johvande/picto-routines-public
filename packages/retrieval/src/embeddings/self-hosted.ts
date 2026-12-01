import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { EmbeddingConfigError, EmbeddingProviderError } from './errors.js';
import type { EmbeddingProvider } from './types.js';

// Self-hosted embedding model over an OpenAI-compatible `POST /v1/embeddings` (PIC-05):
// the second Ollama of `pnpm dev` in development (infra/compose/dev.yml), a self-hosted
// server in production. No model is chosen here: picking one is a model change that needs
// an ADR and an eval pass (OPS-05, open question S09-1), so the model ID is configuration
// and empty by default.

export const DEFAULT_EMBEDDINGS_TIMEOUT_MS = 30_000;
export const DEFAULT_EMBEDDINGS_BATCH_SIZE = 32;

export interface ResolvedAddress {
  address: string;
  family: number;
}

/** Every A and AAAA address of a host name. Injected in tests, so they never use real DNS. */
export type HostResolver = (hostname: string) => Promise<ResolvedAddress[]>;

/** One POST to the embeddings endpoint, to an address that already passed the local check. */
export interface TransportRequest {
  /** The endpoint as configured; its host goes in the Host header (and TLS server name). */
  url: URL;
  /** The checked address to connect to. The transport must not resolve the name again. */
  address: string;
  body: string;
  signal: AbortSignal;
}

export interface TransportResponse {
  status: number;
  json(): Promise<unknown>;
  /** Drops the body unread. */
  discard(): Promise<void>;
}

export type EmbeddingsTransport = (request: TransportRequest) => Promise<TransportResponse>;

export interface SelfHostedEmbedderOptions {
  /** Server root, with or without `/v1` (PICTO_EMBEDDINGS_BASE_URL). */
  baseUrl: string;
  /** Model ID (PICTO_EMBEDDINGS_MODEL). Empty or missing fails on first use. */
  model: string | undefined;
  timeoutMs?: number;
  /** Texts per request. */
  batchSize?: number;
  /** Injected in tests. Defaults to the system resolver (`dns.lookup`, all addresses). */
  resolve?: HostResolver;
  /** Injected in tests. Defaults to node:http or node:https, connecting to the address given. */
  transport?: EmbeddingsTransport;
}

/** Ollama forwards `*-cloud` and `*:cloud` models to ollama.com, which would take data off this host. */
const isCloudModel = (model: string) => /[-:]cloud$/i.test(model);

// Loopback and private networks: 127.0.0.0/8, RFC 1918, ::1 and unique local fc00::/7.
// Everything else is refused, including link-local, unspecified and multicast addresses.
const LOCAL_ADDRESSES = new BlockList();
LOCAL_ADDRESSES.addSubnet('127.0.0.0', 8, 'ipv4');
LOCAL_ADDRESSES.addSubnet('10.0.0.0', 8, 'ipv4');
LOCAL_ADDRESSES.addSubnet('172.16.0.0', 12, 'ipv4');
LOCAL_ADDRESSES.addSubnet('192.168.0.0', 16, 'ipv4');
LOCAL_ADDRESSES.addAddress('::1', 'ipv6');
LOCAL_ADDRESSES.addSubnet('fc00::', 7, 'ipv6');
// BlockList matches IPv4-mapped IPv6 (::ffff:0:0/96) against IPv4 rules; those are refused.
const IPV4_MAPPED = new BlockList();
IPV4_MAPPED.addSubnet('::ffff:0:0', 96, 'ipv6');

/** True for a loopback or private IP address; false for anything else, names included. */
function isLocalAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return LOCAL_ADDRESSES.check(ip, 'ipv4');
  if (version !== 6) return false;
  try {
    return !IPV4_MAPPED.check(ip, 'ipv6') && LOCAL_ADDRESSES.check(ip, 'ipv6');
  } catch {
    return false;
  }
}

const unbracket = (hostname: string) =>
  hostname.startsWith('[') ? hostname.slice(1, -1) : hostname;

/**
 * Literal IPs must be local. Names must be `localhost` or a single label (a container service
 * name such as `embeddings`): any name with a dot could be a hosted service, so it is refused
 * (open question S09-2). Names are resolved and checked again on every request.
 */
function isLocalHost(hostname: string): boolean {
  const host = unbracket(hostname);
  if (isIP(host)) return isLocalAddress(host);
  return host === 'localhost' || (host !== '' && !host.includes('.'));
}

/** `<root>/v1/embeddings` for a validated local base URL. Messages never echo the URL. */
function endpointFor(baseUrl: string): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new EmbeddingConfigError('PICTO_EMBEDDINGS_BASE_URL is not a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new EmbeddingConfigError('PICTO_EMBEDDINGS_BASE_URL must be an http or https URL');
  }
  if (url.username || url.password) {
    throw new EmbeddingConfigError('PICTO_EMBEDDINGS_BASE_URL must not contain credentials');
  }
  if (!isLocalHost(url.hostname)) {
    throw new EmbeddingConfigError(
      'PICTO_EMBEDDINGS_BASE_URL must point to a self-hosted server on this host or a private network',
    );
  }
  let path = url.pathname.replace(/\/+$/, '');
  if (path.endsWith('/v1')) path = path.slice(0, -'/v1'.length);
  return new URL(`${url.origin}${path}/v1/embeddings`);
}

const systemResolver: HostResolver = (hostname) =>
  lookup(hostname, { all: true, family: 0, order: 'verbatim' });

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
 * node:http(s) POST that connects to `address` itself, so no second DNS lookup can swap the
 * address between the check and the connect (DNS rebinding). The Host header and, for https,
 * the TLS server name (SNI and certificate check) keep the configured host. No proxy is used
 * and redirects are never followed: a 3xx is an HTTP error like any other non-2xx.
 */
const nodeTransport: EmbeddingsTransport = ({ url, address, body, signal }) =>
  new Promise((resolve, reject) => {
    const host = unbracket(url.hostname);
    const request = (url.protocol === 'https:' ? https : http).request(
      {
        protocol: url.protocol,
        hostname: address,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          host: url.host,
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
        },
        ...(url.protocol === 'https:' && !isIP(host) ? { servername: host } : {}),
        // Not the global agent: with NODE_USE_ENV_PROXY it would send the request to an
        // HTTP(S)_PROXY host that was never checked.
        agent: false,
        signal,
      },
      (response) => {
        // A reset before json() or discard() runs must not become an unhandled 'error';
        // reading the body still sees it.
        response.on('error', () => undefined);
        resolve({
          status: response.statusCode ?? 0,
          async json() {
            const chunks: Buffer[] = [];
            for await (const chunk of response) chunks.push(chunk as Buffer);
            return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
          },
          async discard() {
            response.destroy();
          },
        });
      },
    );
    request.on('error', reject);
    request.end(body);
  });

const isVector = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/** Vectors in input order, or undefined when the body is not a usable embeddings response. */
function parseVectors(body: unknown, count: number): number[][] | undefined {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data) || data.length !== count) return undefined;
  const out = new Array<number[] | undefined>(count).fill(undefined);
  for (const item of data as { index?: unknown; embedding?: unknown }[]) {
    const { index, embedding } = item ?? {};
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= count) {
      return undefined;
    }
    if (out[index] || !isVector(embedding) || embedding.every((x) => x === 0)) return undefined;
    out[index] = embedding;
  }
  const vectors = out as number[][];
  const dimensions = vectors[0]?.length;
  return vectors.every((v) => v.length === dimensions) ? vectors : undefined;
}

export function createSelfHostedEmbedder(options: SelfHostedEmbedderOptions): EmbeddingProvider {
  const endpoint = endpointFor(options.baseUrl);
  const host = unbracket(endpoint.hostname);
  const model = options.model?.trim() ?? '';
  if (model && isCloudModel(model)) {
    throw new EmbeddingConfigError('PICTO_EMBEDDINGS_MODEL must not be a cloud model');
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_EMBEDDINGS_TIMEOUT_MS;
  const batchSize = options.batchSize ?? DEFAULT_EMBEDDINGS_BATCH_SIZE;
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new EmbeddingConfigError('batchSize must be a positive integer');
  }
  const resolveHost = options.resolve ?? systemResolver;
  const transport = options.transport ?? nodeTransport;

  const modelId = () => {
    if (!model) {
      throw new EmbeddingConfigError(
        'No embedding model configured: set PICTO_EMBEDDINGS_MODEL (no model is chosen yet, see open question S09-1)',
      );
    }
    return model;
  };

  /**
   * The address to connect to for this request. A literal IP was checked at creation. A name
   * is resolved now (A and AAAA) and every address must be local; there is no way around
   * this (PIC-05 allows no hosted embedder). Fails closed when the name does not resolve.
   */
  async function checkedAddress(signal: AbortSignal): Promise<string> {
    if (isIP(host)) return host;
    let addresses: ResolvedAddress[];
    try {
      addresses = await untilAborted(resolveHost(host), signal);
    } catch (cause) {
      throw new EmbeddingProviderError('unavailable', { cause });
    }
    const [first] = addresses;
    if (!first) throw new EmbeddingProviderError('unavailable');
    if (!addresses.every((a) => isLocalAddress(a.address))) {
      throw new EmbeddingProviderError('endpoint-refused');
    }
    return first.address;
  }

  async function embedBatch(texts: string[], signal: AbortSignal | undefined) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([timeout, signal]) : timeout;
    // A caller's abort is reported as unavailable, a timeout as timeout (S09-15).
    const aborted = (cause: unknown) =>
      new EmbeddingProviderError(timeout.aborted ? 'timeout' : 'unavailable', { cause });
    const address = await checkedAddress(combined).catch((error: unknown) => {
      throw combined.aborted ? aborted(error) : error;
    });
    let response: TransportResponse;
    try {
      response = await untilAborted(
        transport({
          url: endpoint,
          address,
          body: JSON.stringify({ model: modelId(), input: texts }),
          signal: combined,
        }),
        combined,
      );
    } catch (cause) {
      throw aborted(cause);
    }
    if (response.status < 200 || response.status > 299) {
      // The body may echo the input, so it is discarded unread.
      await response.discard().catch(() => undefined);
      throw new EmbeddingProviderError('http-error', { status: response.status });
    }
    let body: unknown;
    try {
      body = await untilAborted(response.json(), combined);
    } catch (cause) {
      if (combined.aborted) throw aborted(cause);
      throw new EmbeddingProviderError('bad-response');
    }
    let vectors: number[][] | undefined;
    try {
      vectors = parseVectors(body, texts.length);
    } catch {
      // A malformed body (for example a TypeError on an odd shape) is a bad response.
      vectors = undefined;
    }
    if (!vectors) throw new EmbeddingProviderError('bad-response');
    return vectors;
  }

  return {
    id: 'self-hosted',
    region: 'eu',
    modelId,
    async embed(texts, callOptions = {}) {
      modelId();
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += batchSize) {
        const vectors = await embedBatch(texts.slice(i, i + batchSize), callOptions.signal);
        if (out.length > 0 && vectors[0]?.length !== out[0]?.length) {
          throw new EmbeddingProviderError('bad-response');
        }
        out.push(...vectors);
      }
      return out;
    },
  };
}

type Env = Record<string, string | undefined>;

/** The self-hosted embedder from PICTO_EMBEDDINGS_BASE_URL and PICTO_EMBEDDINGS_MODEL. */
export function embedderFromEnv(
  env: Env,
  options: Omit<SelfHostedEmbedderOptions, 'baseUrl' | 'model'> = {},
): EmbeddingProvider {
  const baseUrl = env['PICTO_EMBEDDINGS_BASE_URL']?.trim();
  if (!baseUrl) throw new EmbeddingConfigError('PICTO_EMBEDDINGS_BASE_URL is not set');
  return createSelfHostedEmbedder({ ...options, baseUrl, model: env['PICTO_EMBEDDINGS_MODEL'] });
}
