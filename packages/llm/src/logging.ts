import type { ProviderErrorCode } from './errors.js';
import type { ProviderId } from './types.js';

// Log records of the provider layer. Closed types with no free-text field: provider,
// model, latency and token counts, plus the event name and a fixed outcome or skip code.
// No prompt, output, label, transcript or user ID can be expressed (CLAUDE.md section 9,
// ANL-01, OPS-01). logging.test.ts proves it.

export interface LlmCallLogRecord {
  event: 'llm.call';
  provider: ProviderId;
  model: string;
  latencyMs: number;
  promptTokens: number | null;
  completionTokens: number | null;
  /** Provider prompt cache counts; 0 when the provider reports none, null when the call failed. */
  cacheWriteTokens: number | null;
  cacheReadTokens: number | null;
  outcome: 'ok' | ProviderErrorCode;
}

/** `non-eu-opt-in-unavailable`: the opt-in could not be read, so it counts as off (S-21). */
export type SkipReason =
  'disabled' | 'locale-not-enabled' | 'non-eu-no-opt-in' | 'non-eu-opt-in-unavailable';

/** A routing decision, recorded without content (llm-harness-spec section 4). */
export interface LlmSkipLogRecord {
  event: 'llm.route.skip';
  provider: ProviderId;
  reason: SkipReason;
}

export type LlmLogRecord = LlmCallLogRecord | LlmSkipLogRecord;

export const LLM_CALL_LOG_KEYS = [
  'event',
  'provider',
  'model',
  'latencyMs',
  'promptTokens',
  'completionTokens',
  'cacheWriteTokens',
  'cacheReadTokens',
  'outcome',
] as const satisfies readonly (keyof LlmCallLogRecord)[];

export const LLM_SKIP_LOG_KEYS = [
  'event',
  'provider',
  'reason',
] as const satisfies readonly (keyof LlmSkipLogRecord)[];

export interface LlmLogger {
  log(record: LlmLogRecord): void;
}
