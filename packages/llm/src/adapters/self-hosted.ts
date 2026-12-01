import dns from 'node:dns';
import { isIP } from 'node:net';
import { LlmProviderError } from '../errors.js';
import type { LlmProvider, LlmRequest, LlmResponse, Region } from '../types.js';
import {
  isLocalAddress,
  isLocalHostName,
  unbracket,
  type HostResolver,
  type ResolvedAddress,
} from './address.js';

// Self-hosted open model over an OpenAI-compatible HTTP API (LLM-02, LLM-05): Ollama or
// llama.cpp in dev, vLLM in production. Structured output uses `response_format` with a
// JSON Schema, which these servers turn into grammar-constrained decoding (LLM-04).
// Its region follows its host (selfHostedRegion), not its name.

/** Dev Ollama from `pnpm dev` (infra/compose/dev.yml). Not the native Ollama on 11434. */
export const DEFAULT_SELF_HOSTED_BASE_URL = 'http://127.0.0.1:51434/v1';
export const DEFAULT_SELF_HOSTED_TIMEOUT_MS = 30_000;

export interface SelfHostedOptions {
  /** Base URL including `/v1`. */
  baseUrl?: string;
  timeoutMs?: number;
  /**
   * `false` sends `reasoning_effort: "none"`, which Ollama's OpenAI endpoint honours (it
   * ignores `think: false`). Absent or `true` sends nothing (QA1-3, ADR-0086). vLLM needs its
   * own field for Qwen3 (`chat_template_kwargs`), a follow-up in the ADR.
   */
  thinking?: boolean;
  /**
   * Exact hosts written on the self-hosted row of the processor register. A host there counts
   * as EU even when it is public (own servers); any other public host does not (S-13 review).
   */
  euHosts?: readonly string[];
  /** Injected in tests. Defaults to the global fetch, looked up at call time. */
  fetch?: typeof fetch;
  /** Injected in tests. Defaults to the system resolver, looked up at call time. */
  resolve?: HostResolver;
}

/** Looked up through the module object at call time, so the test guard can block it. */
const systemResolver: HostResolver = (hostname) =>
  dns.promises.lookup(hostname, { all: true, family: 0, order: 'verbatim' });

interface ChatCompletionBody {
  model?: unknown;
  choices?: { message?: { content?: unknown } }[];
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
}

/**
 * Ollama forwards `*-cloud` and `*:cloud` models to ollama.com (S03-6). Checked here and in
 * the config.
 */
export const isCloudModel = (model: string): boolean => /[-:]cloud$/i.test(model);

const tokenCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * EU only on a loopback or private host (literal IP, `localhost` or a single-label service
 * name), or on a host written exactly on the self-hosted register row. A self-hosted URL that
 * points at a public host such as api.openai.com is non-EU, so the router asks for the
 * per-user opt-in like for any other non-EU provider (S-13 review, PRV-04).
 */
function selfHostedRegion(url: URL | null, euHosts: readonly string[]): Region {
  if (!url) return 'non-eu';
  return euHosts.includes(url.host) || isLocalHostName(url.hostname) ? 'eu' : 'non-eu';
}

export function createSelfHostedProvider(options: SelfHostedOptions = {}): LlmProvider {
  const baseUrl = (options.baseUrl ?? DEFAULT_SELF_HOSTED_BASE_URL).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? DEFAULT_SELF_HOSTED_TIMEOUT_MS;
  const fail = (code: LlmProviderError['code'], extra?: { status?: number; cause?: unknown }) =>
    new LlmProviderError('self-hosted', code, extra);
  const url = URL.parse(baseUrl);
  const host = url ? unbracket(url.hostname) : '';
  const listed = url !== null && (options.euHosts ?? []).includes(url.host);
  const region = selfHostedRegion(url, options.euHosts ?? []);
  const resolveHost = options.resolve ?? systemResolver;

  /**
   * Before every call: a name is resolved, fail closed on any resolver error. When the host is
   * EU because it is local (not listed), every address must be loopback or private. A literal
   * IP was classified at creation. Not pinned: this adapter still uses fetch, so a rebinding
   * window remains between this check and fetch's own lookup (open question S13-13).
   */
  async function hostAllowed(): Promise<boolean> {
    if (!url) return false;
    if (isIP(host)) return true;
    let addresses: ResolvedAddress[];
    try {
      addresses = await Promise.resolve().then(() => resolveHost(host));
    } catch {
      return false;
    }
    if (addresses.length === 0) return false;
    if (region === 'eu' && !listed) return addresses.every((a) => isLocalAddress(a.address));
    return true;
  }

  async function complete(
    request: LlmRequest,
    callOptions: { signal?: AbortSignal } = {},
  ): Promise<LlmResponse> {
    // Ollama forwards `*-cloud` models to ollama.com, which would take data off this host.
    if (isCloudModel(request.model)) throw fail('refused');

    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages,
      temperature: request.temperature ?? 0,
      stream: false,
    };
    if (request.seed !== undefined) body.seed = request.seed;
    if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;
    if (options.thinking === false) body.reasoning_effort = 'none';
    if (request.responseSchema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: request.responseSchema.name,
          schema: request.responseSchema.schema,
          strict: true,
        },
      };
    }

    let timeout: AbortSignal;
    try {
      timeout = AbortSignal.timeout(timeoutMs);
    } catch {
      // RangeError: a time limit the timers do not accept. Config load clamps it already.
      throw fail('refused');
    }
    const signal = callOptions.signal ? AbortSignal.any([timeout, callOptions.signal]) : timeout;
    if (!(await hostAllowed())) throw fail('refused');
    const doFetch = options.fetch ?? globalThis.fetch;

    let response: Response;
    try {
      response = await doFetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        // A local proxy must not forward the prompt to another host (S09-15 a).
        redirect: 'error',
        signal,
      });
    } catch (cause) {
      throw fail(timeout.aborted ? 'timeout' : 'unavailable', { cause });
    }

    if (!response.ok) {
      // The body may echo the prompt, so it is discarded unread.
      await response.body?.cancel().catch(() => undefined);
      throw fail('http-error', { status: response.status });
    }

    let parsed: ChatCompletionBody;
    try {
      parsed = (await response.json()) as ChatCompletionBody;
    } catch {
      throw fail(timeout.aborted ? 'timeout' : 'bad-response');
    }
    const content = parsed.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw fail('bad-response');

    return {
      content,
      model: typeof parsed.model === 'string' && parsed.model ? parsed.model : request.model,
      usage: {
        promptTokens: tokenCount(parsed.usage?.prompt_tokens),
        completionTokens: tokenCount(parsed.usage?.completion_tokens),
      },
    };
  }

  return {
    id: 'self-hosted',
    region,
    capabilities: { structuredOutput: 'json-schema', seed: true },
    complete,
  };
}
