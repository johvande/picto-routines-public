import type { SttProviderErrorCode } from './errors.js';

// Log records of the STT layer. Closed types with no free-text field: provider, model,
// region, latency and a fixed outcome code. No audio, transcript, vocabulary, object key or
// user ID can be expressed (CLAUDE.md section 9, ANL-01, OPS-01, privacy-requirements.md
// section 4). pipeline.test.ts proves it.

export interface SttCallLogRecord {
  event: 'stt.call';
  provider: 'self-hosted';
  region: 'eu';
  model: string;
  latencyMs: number;
  outcome: 'ok' | SttProviderErrorCode;
}

/** `retried`: the first delete failed and the second removed the object. */
export interface SttDeleteLogRecord {
  event: 'stt.audio.delete';
  outcome: 'deleted' | 'retried' | 'failed';
}

export type SttLogRecord = SttCallLogRecord | SttDeleteLogRecord;

export const STT_LOG_KEYS = {
  'stt.call': ['event', 'provider', 'region', 'model', 'latencyMs', 'outcome'],
  'stt.audio.delete': ['event', 'outcome'],
} as const satisfies {
  'stt.call': readonly (keyof SttCallLogRecord)[];
  'stt.audio.delete': readonly (keyof SttDeleteLogRecord)[];
};

export interface SttLogger {
  log(record: SttLogRecord): void;
}
