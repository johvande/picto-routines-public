// Provider-agnostic model interface (LLM-02, docs/llm-harness-spec.md section 4).
// Callers depend on these types only; adapters live in src/adapters/.

/** Every adapter LLM-02 allows; each has a real adapter in src/adapters/ (S-11, S-13). */
export const PROVIDER_IDS = [
  'self-hosted',
  'openrouter',
  'openai',
  'gemini',
  'anthropic',
  'mistral',
  'xai',
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** Where a provider processes data. `non-eu` providers need the user's opt-in (PRV-04). */
export type Region = 'eu' | 'non-eu';

export interface ProviderCapabilities {
  /** How the adapter enforces the shared JSON Schema (LLM-04). */
  structuredOutput: 'json-schema' | 'tool-calling';
  /** Whether a fixed seed is honoured (LLM-07). */
  seed: boolean;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ResponseSchema {
  name: string;
  schema: Record<string, unknown>;
}

export interface LlmRequest {
  model: string;
  messages: ChatMessage[];
  /** When set, the adapter asks for output matching this schema (LLM-04). Callers still validate. */
  responseSchema?: ResponseSchema;
  /** Defaults to 0 (LLM-07). */
  temperature?: number;
  seed?: number;
  maxTokens?: number;
  /**
   * How many messages after the system message are the prompt's few-shot examples, never
   * user input. Adapters with prompt caching may cache up to the last of them. Absent: 0.
   */
  fewShotMessages?: number;
}

export interface TokenUsage {
  /** Total input tokens, cached ones included, so counts stay comparable with and without caching. */
  promptTokens: number | null;
  completionTokens: number | null;
  /** Input tokens written to the provider's prompt cache. Set only by adapters that cache. */
  cacheWriteTokens?: number;
  /** Input tokens read from the provider's prompt cache. Set only by adapters that cache. */
  cacheReadTokens?: number;
}

export interface LlmResponse {
  content: string;
  /** Model ID the provider reports, or the requested one when it reports none. */
  model: string;
  usage: TokenUsage;
}

export interface LlmProvider {
  readonly id: ProviderId;
  readonly region: Region;
  readonly capabilities: ProviderCapabilities;
  complete(request: LlmRequest, options?: { signal?: AbortSignal }): Promise<LlmResponse>;
}
