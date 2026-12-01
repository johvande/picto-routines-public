// Anthropic prompt caching (docs/llm-harness-spec.md section 6). Pure: no network, no I/O.
// The cached prefix is tools, then system, then the prompt's few-shot examples. A
// cache_control marker goes on the last of those blocks only. The variable user message
// and anything after it are never marked, so user content is never written to the cache.
// The request still works when nothing is cached; caching only changes cost and latency.

export type PromptCacheTtl = '5m' | '1h';

export interface PromptCacheConfig {
  enabled: boolean;
  ttl: PromptCacheTtl;
}

/** Interactive app with short bursts: the 5 minute TTL. A 1 hour write costs 2x base input. */
export const DEFAULT_PROMPT_CACHE: PromptCacheConfig = { enabled: true, ttl: '5m' };

/** The API accepts at most this many cache_control markers per request. */
export const MAX_CACHE_BREAKPOINTS = 4;

/** Minimum cacheable prefix in tokens, by model family. Below it nothing is cached. */
export const MIN_CACHEABLE_TOKENS: Readonly<Record<string, number>> = {
  'claude-sonnet-5-5': 512,
  'claude-opus-5-5': 512,
  'claude-haiku-5-5': 512,
  'claude-opus-5': 512,
  'claude-sonnet-5': 1024,
  'claude-sonnet-4-6': 1024,
  'claude-sonnet-4-5': 1024,
  'claude-sonnet-4': 1024,
  'claude-opus-4-8': 1024,
  'claude-opus-4': 1024,
  'claude-3-5-haiku': 2048,
  'claude-opus-4-7': 2048,
  'claude-haiku-4-5': 4096,
  'claude-opus-4-5': 4096,
  'claude-opus-4-6': 4096,
};

/** Unknown models get the highest known minimum, so they are never marked by mistake. */
export const UNKNOWN_MODEL_MIN_TOKENS = 4096;

const FAMILIES = Object.keys(MIN_CACHEABLE_TOKENS);

/**
 * A family matches the whole ID, or the ID followed by a snapshot date (`-20251001`) or an
 * `@` suffix. Any other suffix (a newer minor version) is an unknown model.
 */
const SNAPSHOT_SUFFIX = /^(?:-\d{8}|@)/;
const inFamily = (model: string, family: string) =>
  model === family ||
  (model.startsWith(family) && SNAPSHOT_SUFFIX.test(model.slice(family.length)));

/** The minimum for a model ID; the conservative default for an unknown model. */
export function minCacheableTokens(model: string): number {
  const family = FAMILIES.find((f) => inFamily(model, f));
  return family === undefined ? UNKNOWN_MODEL_MIN_TOKENS : (MIN_CACHEABLE_TOKENS[family] ?? 0);
}

/**
 * A deliberately low token estimate: characters divided by 4, rounded down. Low means a
 * prefix is marked only when it surely qualifies. A wrong skip only loses the saving.
 */
export const estimateTokens = (chars: number): number => Math.floor(chars / 4);

export interface CacheControl {
  type: 'ephemeral';
  ttl?: '1h';
}

export interface AnthropicTextBlock {
  type: 'text';
  text: string;
  cache_control?: CacheControl;
}

export interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | AnthropicTextBlock[];
}

export interface AnthropicTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export interface PromptParts {
  tools: AnthropicTool[] | undefined;
  system: string | undefined;
  /** The non-system messages in order. */
  messages: AnthropicMessage[];
  /**
   * How many leading entries of `messages` are the prompt's few-shot examples (never user
   * input). Clamped so the final message is never part of the prefix.
   */
  fewShotMessages: number;
}

export interface CachedParts {
  /** A string when no marker is placed (today's body), else one text block. */
  system: string | AnthropicTextBlock[] | undefined;
  messages: AnthropicMessage[];
  /** Number of cache_control markers placed: 0 or 1. */
  breakpoints: number;
}

const contentText = (content: AnthropicMessage['content']) =>
  typeof content === 'string' ? content : content.map((b) => b.text).join('');

const marker = (ttl: PromptCacheTtl): CacheControl =>
  ttl === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' };

const marked = (text: string, ttl: PromptCacheTtl): AnthropicTextBlock[] => [
  { type: 'text', text, cache_control: marker(ttl) },
];

/**
 * Places one cache_control marker on the last stable block: the last few-shot message when
 * there are any, else the system block. Returns the parts unchanged (so the body is
 * byte-identical to a request without caching) when caching is disabled, when there is no
 * stable block, or when the estimated prefix is below the model minimum.
 */
export function applyPromptCache(
  model: string,
  parts: PromptParts,
  config: PromptCacheConfig,
): CachedParts {
  const unchanged: CachedParts = {
    system: parts.system,
    messages: parts.messages,
    breakpoints: 0,
  };
  if (!config.enabled) return unchanged;

  const stable = Math.max(0, Math.min(parts.fewShotMessages, parts.messages.length - 1));
  if (stable === 0 && parts.system === undefined) return unchanged;

  const prefixChars =
    (parts.tools === undefined ? 0 : JSON.stringify(parts.tools).length) +
    (parts.system?.length ?? 0) +
    parts.messages.slice(0, stable).reduce((n, m) => n + contentText(m.content).length, 0);
  if (estimateTokens(prefixChars) < minCacheableTokens(model)) return unchanged;

  let result: CachedParts;
  if (stable === 0) {
    result = {
      system: marked(parts.system ?? '', config.ttl),
      messages: parts.messages,
      breakpoints: 1,
    };
  } else {
    const last = parts.messages[stable - 1];
    if (last === undefined) return unchanged;
    const messages = [...parts.messages];
    messages[stable - 1] = {
      role: last.role,
      content: marked(contentText(last.content), config.ttl),
    };
    result = { system: parts.system, messages, breakpoints: 1 };
  }
  if (countBreakpoints(result) > MAX_CACHE_BREAKPOINTS) {
    throw new Error(`prompt cache: more than ${MAX_CACHE_BREAKPOINTS} breakpoints`);
  }
  return result;
}

/** Counts cache_control markers in system and messages. */
export function countBreakpoints(parts: Pick<CachedParts, 'system' | 'messages'>): number {
  const inBlocks = (content: string | AnthropicTextBlock[] | undefined) =>
    Array.isArray(content) ? content.filter((b) => b.cache_control !== undefined).length : 0;
  return inBlocks(parts.system) + parts.messages.reduce((n, m) => n + inBlocks(m.content), 0);
}

/** Finite numbers only, as in hosted-http.ts. That module does I/O, so it is not imported. */
const tokenCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export interface CacheUsage {
  /** Total input: input_tokens plus cache writes plus cache reads. Null when input_tokens is missing. */
  promptTokens: number | null;
  completionTokens: number | null;
  cacheWriteTokens: number;
  cacheReadTokens: number;
}

/**
 * Parses Anthropic `usage`. The API counts only tokens after the last breakpoint in
 * input_tokens, so promptTokens adds the cache fields back and stays comparable with and
 * without caching. Missing cache fields count as 0.
 */
export function parseAnthropicUsage(usage: Record<string, unknown>): CacheUsage {
  const input = tokenCount(usage.input_tokens);
  const cacheWriteTokens = tokenCount(usage.cache_creation_input_tokens) ?? 0;
  const cacheReadTokens = tokenCount(usage.cache_read_input_tokens) ?? 0;
  return {
    promptTokens: input === null ? null : input + cacheWriteTokens + cacheReadTokens,
    completionTokens: tokenCount(usage.output_tokens),
    cacheWriteTokens,
    cacheReadTokens,
  };
}

/** Multipliers on the base input price. Output is not affected by caching. */
export const CACHE_PRICE_MULTIPLIERS = {
  write5m: 1.25,
  write1h: 2,
  read: 0.1,
  /** Sonnet 5.5 and Opus 5.5 read at 0.05x. */
  readLatest: 0.05,
} as const;

/**
 * Input cost in base-input-token units: uncached tokens at 1x, writes at the TTL's write
 * multiplier, reads at the model's read multiplier. Multiply by the base price per token.
 */
export function cachedInputUnits(
  model: string,
  usage: { promptTokens: number; cacheWriteTokens: number; cacheReadTokens: number },
  ttl: PromptCacheTtl,
): number {
  const uncached = usage.promptTokens - usage.cacheWriteTokens - usage.cacheReadTokens;
  const write = ttl === '1h' ? CACHE_PRICE_MULTIPLIERS.write1h : CACHE_PRICE_MULTIPLIERS.write5m;
  const latest = ['claude-sonnet-5-5', 'claude-opus-5-5'].some((f) => inFamily(model, f));
  const read = latest ? CACHE_PRICE_MULTIPLIERS.readLatest : CACHE_PRICE_MULTIPLIERS.read;
  return uncached + usage.cacheWriteTokens * write + usage.cacheReadTokens * read;
}
