// Public interface of the API stt module (BE-03, S-27): the voice upload route, the private
// bucket audio store and the voice locale check. The pipeline and the STT adapter live in
// packages/stt; server.ts wires them once the API can import that package (S05-11, S27-1).
import type { AccountVocabularyPort } from './routes.js';

export {
  AUDIO_MAX_BYTES,
  STT_TRANSCRIPTIONS_PATH,
  registerSttRoutes,
  registerSttUnavailable,
  type AccountVocabularyPort,
  type SttPipelinePort,
  type SttRoutesOptions,
  type TranscriptPort,
  type TranscriptionInputPort,
} from './routes.js';
export { createS3AudioStore, type S3AudioStore } from './s3-audio-store.js';
export { LOCALES_CONFIG_PATH, readVoiceLocales, voiceLocalesFrom } from './voice-locales.js';

/**
 * The account vocabulary for post-correction (STT-04): the nicknames of the parent's children.
 * Local words stay empty until the parent can enter them (open question S27-5).
 */
export function childNicknameVocabulary(children: {
  list(accountId: string): Promise<readonly { nickname: string }[]>;
}): (userId: string) => Promise<AccountVocabularyPort> {
  return async (userId) => ({
    nicknames: (await children.list(userId)).map((child) => child.nickname),
    localWords: [],
  });
}
