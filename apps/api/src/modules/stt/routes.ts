// Voice upload route (S-27, STT-01 to STT-04). The parent's browser sends the recording as the
// request body with its audio Content-Type. Login, Origin and the voice flag of the account
// locale are checked before the body is read; then the pipeline stores, transcribes, deletes
// and post-corrects (packages/stt). Nothing here logs: audio, transcripts and nicknames are
// user data (ANL-01). Errors answer with stable codes only.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService, AuthUser } from '../accounts/index.js';
import { abortOnClose } from '../routines/abort-on-close.js';

export const STT_TRANSCRIPTIONS_PATH = '/v1/stt/transcriptions';

/** Same as AUDIO_LIMITS.maxBytes in packages/stt (a test keeps them equal). */
export const AUDIO_MAX_BYTES = 8 * 1024 * 1024;

// The compiled API cannot import the packages/stt source (S05-11), so the pipeline is passed
// in and described here by shape. packages/stt/src/api-route.integration.test.ts runs the
// real pipeline through this route, which checks that the shapes fit.

export interface AccountVocabularyPort {
  nicknames: readonly string[];
  localWords: readonly string[];
}

export interface TranscriptionInputPort {
  userId: string;
  locale: string;
  audio: Uint8Array;
  contentType: string;
  vocabulary: AccountVocabularyPort;
  signal?: AbortSignal;
}

export interface TranscriptPort {
  text: string;
  rawText: string;
  corrected: boolean;
  language: string;
  languageHint: string | null;
  durationSeconds: number;
}

/** `transcribe` rejects with a `TranscriptionError` (name) carrying `code` and `resetsAt`. */
export interface SttPipelinePort {
  transcribe(input: TranscriptionInputPort): Promise<TranscriptPort>;
}

export interface SttRoutesOptions {
  service: AuthService;
  /** Public origin of the web app (PICTO_PUBLIC_URL). */
  publicUrl: string;
  /** True when the locale has `voice: true` in config/locales.json. */
  voiceLocale: (locale: string) => boolean;
  pipeline: SttPipelinePort;
  /** The account vocabulary for post-correction (STT-04). */
  vocabulary: (userId: string) => Promise<AccountVocabularyPort>;
}

/** Pipeline error code to HTTP status and the code the web app maps to a message. */
const PIPELINE_ERRORS: Record<string, [number, string]> = {
  'invalid-audio': [415, 'unsupported-audio-type'],
  'quota-exceeded': [429, 'stt-quota-exceeded'],
  'quota-unavailable': [503, 'stt-quota-unavailable'],
  'storage-failed': [503, 'stt-storage-unavailable'],
  'stt-failed': [502, 'stt-failed'],
  'stt-timeout': [504, 'stt-timeout'],
  'audio-delete-failed': [500, 'audio-delete-failed'],
  'audio-too-long': [422, 'audio-too-long'],
  'duration-unknown': [422, 'audio-duration-unknown'],
  'empty-transcript': [422, 'empty-transcript'],
};

interface PipelineError {
  code: string;
  resetsAt?: unknown;
}

const isPipelineError = (error: unknown): error is PipelineError =>
  error instanceof Error &&
  error.name === 'TranscriptionError' &&
  typeof (error as { code?: unknown }).code === 'string';

export function registerSttRoutes(app: FastifyInstance, options: SttRoutesOptions): void {
  const origin = new URL(options.publicUrl).origin;
  const users = new WeakMap<FastifyRequest, AuthUser>();

  void app.register(async (scope) => {
    // Only audio bodies, as raw bytes, up to the limit. Other types answer 415.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser(
      /^audio\//i,
      { parseAs: 'buffer', bodyLimit: AUDIO_MAX_BYTES },
      (_request, body, done) => done(null, body),
    );

    scope.setErrorHandler((error: { statusCode?: number }, _request, reply) => {
      if (error.statusCode === 413) return reply.code(413).send({ error: 'audio-too-large' });
      if (error.statusCode === 415)
        return reply.code(415).send({ error: 'unsupported-audio-type' });
      if (error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500) {
        return reply.code(400).send({ error: 'invalid-audio' });
      }
      return reply.code(500).send({ error: 'stt-failed' });
    });

    // Before the body is read, so no audio is received for a request that will be refused.
    scope.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
      if (request.headers.origin !== origin) {
        return reply.code(403).send({ error: 'forbidden-origin' });
      }
      const user = await options.service.currentUser(request, reply);
      if (!user) return reply.code(401).send({ error: 'login-required' });
      if (!options.voiceLocale(user.locale)) {
        return reply.code(409).send({ error: 'voice-not-enabled' });
      }
      users.set(request, user);
    });

    scope.post(STT_TRANSCRIPTIONS_PATH, async (request, reply) => {
      const user = users.get(request);
      if (!user) return reply.code(401).send({ error: 'login-required' });
      const body = request.body;
      if (body !== undefined && body !== null && !Buffer.isBuffer(body)) {
        return reply.code(415).send({ error: 'unsupported-audio-type' });
      }
      if (!body || body.length === 0) return reply.code(400).send({ error: 'empty-audio' });

      // Stop the engine call when the parent goes away before the answer.
      const signal = abortOnClose(request, reply);
      try {
        const transcript = await options.pipeline.transcribe({
          userId: user.id,
          locale: user.locale,
          audio: new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
          contentType: request.headers['content-type'] ?? '',
          vocabulary: await options.vocabulary(user.id),
          signal,
        });
        return reply.send({
          transcript: {
            text: transcript.text,
            rawText: transcript.rawText,
            corrected: transcript.corrected,
            language: transcript.language,
            languageHint: transcript.languageHint,
            durationSeconds: transcript.durationSeconds,
          },
        });
      } catch (error) {
        const mapped =
          isPipelineError(error) && Object.hasOwn(PIPELINE_ERRORS, error.code)
            ? PIPELINE_ERRORS[error.code]
            : undefined;
        if (!mapped) return reply.code(500).send({ error: 'stt-failed' });
        const [status, code] = mapped;
        if (code === 'stt-quota-exceeded' && isPipelineError(error)) {
          const resetsAt = error.resetsAt instanceof Date ? error.resetsAt.toISOString() : null;
          return reply.code(status).send({ error: code, resetsAt });
        }
        return reply.code(status).send({ error: code });
      }
    });
  });
}

/** Without STT wired the route answers 503, like the login routes without login. */
export function registerSttUnavailable(app: FastifyInstance): void {
  void app.register(async (scope) => {
    // Drop any body unkept, so the answer is always the 503.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_request, payload, done) => {
      payload.resume();
      done(null, undefined);
    });
    scope.all(STT_TRANSCRIPTIONS_PATH, (_request, reply) =>
      reply.code(503).send({ error: 'stt-unavailable' }),
    );
  });
}
