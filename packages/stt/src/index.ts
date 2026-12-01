// Speech-to-text (STT-01 to STT-04): one provider interface, the self-hosted Whisper-class
// adapter, the transcript post-correction step and the upload-transcribe-delete pipeline.
// Relative imports carry `.js` so NodeNext code (apps/api tests) can import this source.
// Test helpers live in `@picto/stt/testing`.
export type { SttProvider, SttRequest, SttResult } from './types.js';
export { SttConfigError, SttProviderError, type SttProviderErrorCode } from './errors.js';
export {
  createSpeachesProvider,
  DEFAULT_STT_TIMEOUT_MS,
  type SpeachesOptions,
} from './adapters/speaches.js';
export {
  AUDIO_CONTENT_TYPES,
  AUDIO_LIMITS,
  audioContentType,
  matchesAudioSignature,
  type AudioContentType,
} from './audio.js';
export { languageHint, sttLanguage } from './language.js';
export type { HostResolver, ResolvedAddress } from './adapters/address.js';
export {
  correctTranscript,
  DEFAULT_CORRECTION_STEP_TIMEOUT_MS,
  type AccountVocabulary,
  type CorrectionInput,
  type CorrectionResult,
  type TranscriptCorrector,
} from './correction.js';
export {
  STT_LOG_KEYS,
  type SttCallLogRecord,
  type SttDeleteLogRecord,
  type SttLogger,
  type SttLogRecord,
} from './logging.js';
export {
  AUDIO_KEY_PREFIX,
  DEFAULT_STORE_TIMEOUT_MS,
  DEFAULT_TRANSCRIPTION_TIMEOUT_MS,
  createTranscriptionPipeline,
  TranscriptionError,
  type AudioStore,
  type StoredAudio,
  type SttQuota,
  type SttQuotaDecision,
  type Transcript,
  type TranscriptionErrorCode,
  type TranscriptionInput,
  type TranscriptionPipeline,
  type TranscriptionPipelineOptions,
} from './pipeline.js';
