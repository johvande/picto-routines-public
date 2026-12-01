import { randomUUID } from 'node:crypto';
import { AUDIO_LIMITS, audioContentType, matchesAudioSignature } from './audio.js';
import {
  correctTranscript,
  type AccountVocabulary,
  type TranscriptCorrector,
} from './correction.js';
import { SttProviderError } from './errors.js';
import { languageHint, sttLanguage } from './language.js';
import type { SttLogger } from './logging.js';
import type { SttProvider, SttResult } from './types.js';

// Voice input from upload to transcript (STT-01 to STT-04, MON-03). Order:
// 1. check the audio (type, signature, size) and the account language; nothing stored yet;
// 2. count one STT unit for the user, fail closed (MON-03); nothing stored when refused;
// 3. store the audio in the private bucket under a random key; on the time limit the put is
//    aborted and the pipeline still waits for it to settle, so it cannot land after the delete;
// 4. transcribe it in the account language within the time limit;
// 5. delete it, always, whatever 3 and 4 did (STT-03): the version the put wrote, or the
//    plain key when there is none; one retry, and no transcript is returned when the object
//    may still exist;
// 6. check the duration and the text, then post-correct with the account vocabulary.
// Errors carry codes only, never text or audio.

export interface StoredAudio {
  /** The version the put wrote on a versioned bucket; null when the bucket keeps none. */
  versionId: string | null;
}

export interface AudioStore {
  /** Stops the request when `signal` aborts (time limit); it may still have been written. */
  put(
    key: string,
    bytes: Uint8Array,
    contentType: string,
    options: { signal: AbortSignal },
  ): Promise<StoredAudio>;
  /**
   * Removes exactly `versionId` of the key, or the plain key when it is null. Removing an
   * object that does not exist succeeds.
   */
  delete(key: string, versionId: string | null): Promise<void>;
}

export interface SttQuotaDecision {
  allowed: boolean;
  remaining: number;
  resetsAt: Date;
}

/** The STT half of the `@picto/llm` QuotaStore (MON-03); that store fits as is. */
export interface SttQuota {
  consume(userId: string, kind: 'stt'): Promise<SttQuotaDecision>;
  refund(userId: string, kind: 'stt', decision: SttQuotaDecision): Promise<void>;
}

export type TranscriptionErrorCode =
  | 'invalid-audio'
  | 'quota-exceeded'
  | 'quota-unavailable'
  | 'storage-failed'
  | 'stt-failed'
  | 'stt-timeout'
  | 'audio-delete-failed'
  | 'audio-too-long'
  | 'duration-unknown'
  | 'empty-transcript';

export class TranscriptionError extends Error {
  readonly code: TranscriptionErrorCode;
  /** For `quota-exceeded`: when the count starts again. */
  readonly resetsAt: Date | undefined;

  constructor(code: TranscriptionErrorCode, options: { resetsAt?: Date; cause?: unknown } = {}) {
    super(`Transcription failed: ${code}`, { cause: options.cause });
    this.name = 'TranscriptionError';
    this.code = code;
    this.resetsAt = options.resetsAt;
  }
}

export interface TranscriptionInput {
  userId: string;
  /** Account locale (BCP 47); its language is the STT language (STT-02). */
  locale: string;
  audio: Uint8Array;
  /** Content-Type header of the upload. */
  contentType: string;
  vocabulary: AccountVocabulary;
  signal?: AbortSignal;
}

export interface Transcript {
  /** Post-corrected text, for the parent to check and edit before parsing. */
  text: string;
  /** What the engine heard, NFC and trimmed. */
  rawText: string;
  corrected: boolean;
  /** The account language that was used. */
  language: string;
  /** A different language the engine detected; a suggestion only (STT-02). */
  languageHint: string | null;
  durationSeconds: number;
}

export interface TranscriptionPipeline {
  transcribe(input: TranscriptionInput): Promise<Transcript>;
}

export interface TranscriptionPipelineOptions {
  provider: SttProvider;
  model: string;
  /** The private bucket (BE-05). */
  store: AudioStore;
  quota: SttQuota;
  /** Absent until the LLM corrector exists (S-12); the transcript is then kept as heard. */
  corrector?: TranscriptCorrector;
  log?: SttLogger;
  /** Time limit for the engine call, on top of the adapter's own. */
  timeoutMs?: number;
  /**
   * Time limit for each put and delete. A put over the limit is aborted, then given the same
   * time again to settle before the delete. A hung delete counts as a failed attempt, so it is
   * retried and reported instead of holding the request open.
   */
  storeTimeoutMs?: number;
  /**
   * Time limit for the post-correction (default DEFAULT_CORRECTION_STEP_TIMEOUT_MS); over it
   * the transcript is kept as heard.
   */
  correctionTimeoutMs?: number;
}

export const AUDIO_KEY_PREFIX = 'stt-audio/';
export const DEFAULT_TRANSCRIPTION_TIMEOUT_MS = 60_000;
export const DEFAULT_STORE_TIMEOUT_MS = 10_000;

const TIMED_OUT = Symbol('timed out');

/** The promise's value, or TIMED_OUT once `ms` have passed. A rejection passes through. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
  });
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** How a put ended. `unsettled`: it neither answered nor stopped after the abort. */
type PutOutcome =
  | { kind: 'stored'; versionId: string | null }
  | { kind: 'failed'; versionId: string | null; cause: unknown }
  | { kind: 'unsettled'; settled: Promise<StoredAudio | undefined> };

export function createTranscriptionPipeline(
  options: TranscriptionPipelineOptions,
): TranscriptionPipeline {
  const { provider, model, store, quota, corrector } = options;
  const log = (record: Parameters<SttLogger['log']>[0]) => options.log?.log(record);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TRANSCRIPTION_TIMEOUT_MS;
  const storeTimeoutMs = options.storeTimeoutMs ?? DEFAULT_STORE_TIMEOUT_MS;

  /**
   * Puts within the time limit. Over the limit the put is aborted and then awaited for the
   * same time again, so a write that was already under way settles before the delete is sent
   * (a delete that overtakes the put would leave the audio behind). A put that settles only
   * after the limit counts as failed, but its version ID is still used for the delete.
   */
  async function putAudio(
    key: string,
    audio: Uint8Array,
    contentType: string,
  ): Promise<PutOutcome> {
    const controller = new AbortController();
    const put = Promise.resolve().then(() =>
      store.put(key, audio, contentType, { signal: controller.signal }),
    );
    const settled = put.then(
      (stored) => ({ ok: true as const, versionId: stored.versionId }),
      (cause: unknown) => ({ ok: false as const, cause }),
    );
    let outcome = await within(settled, storeTimeoutMs);
    if (outcome !== TIMED_OUT) {
      return outcome.ok
        ? { kind: 'stored', versionId: outcome.versionId }
        : { kind: 'failed', versionId: null, cause: outcome.cause };
    }
    const limit = new Error('store time limit');
    controller.abort(limit);
    outcome = await within(settled, storeTimeoutMs);
    if (outcome === TIMED_OUT) {
      return {
        kind: 'unsettled',
        settled: put.then(
          (stored) => stored,
          () => undefined,
        ),
      };
    }
    return {
      kind: 'failed',
      versionId: outcome.ok ? outcome.versionId : null,
      cause: outcome.ok ? limit : outcome.cause,
    };
  }

  /**
   * Deletes the version the put wrote (or the plain key) with one retry; false when the
   * object may still exist. `deleted` is logged only after the store confirmed the delete.
   */
  async function deleteAudio(key: string, versionId: string | null): Promise<boolean> {
    for (const attempt of [1, 2]) {
      try {
        const done = await within(store.delete(key, versionId), storeTimeoutMs);
        if (done === TIMED_OUT) continue;
        log({ event: 'stt.audio.delete', outcome: attempt === 1 ? 'deleted' : 'retried' });
        return true;
      } catch {
        // Retry once, then report.
      }
    }
    log({ event: 'stt.audio.delete', outcome: 'failed' });
    return false;
  }

  async function transcribeStored(
    audio: Uint8Array,
    contentType: string,
    language: string,
    signal: AbortSignal | undefined,
  ): Promise<SttResult> {
    const timeout = AbortSignal.timeout(timeoutMs);
    const started = performance.now();
    const outcome = (o: 'ok' | SttProviderError['code']) =>
      log({
        event: 'stt.call',
        provider: provider.id,
        region: provider.region,
        model,
        latencyMs: Math.round(performance.now() - started),
        outcome: o,
      });
    try {
      const result = await provider.transcribe(
        { model, audio, contentType, language },
        { signal: signal ? AbortSignal.any([timeout, signal]) : timeout },
      );
      outcome('ok');
      return result;
    } catch (cause) {
      outcome(cause instanceof SttProviderError ? cause.code : 'unavailable');
      // A caller that went away is not an engine timeout.
      const timedOut =
        !signal?.aborted &&
        (timeout.aborted || (cause instanceof SttProviderError && cause.code === 'timeout'));
      throw new TranscriptionError(timedOut ? 'stt-timeout' : 'stt-failed', { cause });
    }
  }

  return {
    async transcribe(input) {
      const contentType = audioContentType(input.contentType);
      const language = sttLanguage(input.locale);
      const { audio } = input;
      if (
        !contentType ||
        !language ||
        audio.length === 0 ||
        audio.length > AUDIO_LIMITS.maxBytes ||
        !matchesAudioSignature(contentType, audio)
      ) {
        throw new TranscriptionError('invalid-audio');
      }

      let decision: SttQuotaDecision;
      try {
        decision = await quota.consume(input.userId, 'stt');
      } catch (cause) {
        throw new TranscriptionError('quota-unavailable', { cause });
      }
      if (!decision.allowed) {
        throw new TranscriptionError('quota-exceeded', { resetsAt: decision.resetsAt });
      }

      const key = `${AUDIO_KEY_PREFIX}${randomUUID()}`;
      // Nothing reached the engine when the put failed: give the unit back. Best effort.
      const refund = () => quota.refund(input.userId, 'stt', decision).catch(() => undefined);
      const put = await putAudio(key, audio, contentType);
      if (put.kind === 'unsettled') {
        // The put ignored the abort and may still land, so no delete can be ordered after it
        // now. The delete is sent once it settles; until then the object may exist.
        await refund();
        log({ event: 'stt.audio.delete', outcome: 'failed' });
        void put.settled.then((stored) => deleteAudio(key, stored?.versionId ?? null));
        throw new TranscriptionError('audio-delete-failed');
      }

      let result: SttResult | undefined;
      let failure: TranscriptionError | undefined;
      if (put.kind === 'failed') {
        await refund();
        failure = new TranscriptionError('storage-failed', { cause: put.cause });
      } else {
        try {
          result = await transcribeStored(audio, contentType, language, input.signal);
        } catch (error) {
          failure =
            error instanceof TranscriptionError
              ? error
              : new TranscriptionError('stt-failed', { cause: error });
        }
      }
      // Also after a failed put: the store may have written the object before failing.
      if (!(await deleteAudio(key, put.versionId))) {
        throw new TranscriptionError('audio-delete-failed');
      }
      if (failure || !result) throw failure ?? new TranscriptionError('stt-failed');

      // After the engine: the duration comes from what the engine measured (S27-3); no
      // container parser reads it from the upload before.
      if (result.durationSeconds === null) throw new TranscriptionError('duration-unknown');
      if (result.durationSeconds > AUDIO_LIMITS.maxDurationSeconds) {
        throw new TranscriptionError('audio-too-long');
      }
      const rawText = result.text.normalize('NFC').trim();
      if (rawText === '') throw new TranscriptionError('empty-transcript');

      const correction = await correctTranscript(
        corrector,
        { text: rawText, language, vocabulary: input.vocabulary },
        { signal: input.signal, timeoutMs: options.correctionTimeoutMs },
      );
      return {
        text: correction.text,
        rawText,
        corrected: correction.corrected,
        language,
        languageHint: languageHint(language, result.detectedLanguage),
        durationSeconds: result.durationSeconds,
      };
    },
  };
}
