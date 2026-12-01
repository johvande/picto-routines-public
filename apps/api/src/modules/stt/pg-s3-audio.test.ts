// Delete-after-transcription against the dev S3 private bucket (STT-03, S-27). The real
// pipeline from packages/stt (imported by relative path, S05-11) with the S3 audio store and a
// fake STT engine: after success and after every failure the object is gone.
// Runs when PICTO_S3_ENDPOINT is set (pnpm test:db); skipped otherwise.
import { randomUUID } from 'node:crypto';
import {
  HeadObjectCommand,
  ListObjectVersionsCommand,
  ListObjectsV2Command,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  AUDIO_KEY_PREFIX,
  createTranscriptionPipeline,
  TranscriptionError,
  type SttQuota,
} from '../../../../../packages/stt/src/index.js';
import {
  createFakeSttProvider,
  type FakeSttStep,
} from '../../../../../packages/stt/src/testing/index.js';
import { loadConfig } from '../../config.js';
import { createFakeAuthService } from '../accounts/index.js';
import { STT_TRANSCRIPTIONS_PATH, createS3AudioStore, registerSttRoutes } from './index.js';

const config = loadConfig(process.env);
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42]);
const PUBLIC_URL = 'http://localhost:5173';

const allow: SttQuota = {
  consume: async () => ({ allowed: true, remaining: 1, resetsAt: new Date(0) }),
  refund: async () => undefined,
};
const deny: SttQuota = {
  consume: async () => ({ allowed: false, remaining: 0, resetsAt: new Date(0) }),
  refund: async () => undefined,
};

if (config.s3) {
  const s3 = config.s3;

  describe('STT audio in the dev S3 private bucket', () => {
    const base = createS3AudioStore(s3);
    /** The S3 store, recording each key it was asked to write. */
    const recordingStore = () => {
      const keys: string[] = [];
      return {
        keys,
        put: (key: string, bytes: Uint8Array, type: string, options: { signal: AbortSignal }) => {
          keys.push(key);
          return base.put(key, bytes, type, options);
        },
        delete: (key: string, versionId: string | null) => base.delete(key, versionId),
      };
    };

    const exists = async (key: string) => {
      try {
        await base.client.send(new HeadObjectCommand({ Bucket: base.bucket, Key: key }));
        return true;
      } catch (error) {
        if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404) {
          return false;
        }
        throw error;
      }
    };
    const listed = async () => {
      const out = await base.client.send(
        new ListObjectsV2Command({ Bucket: base.bucket, Prefix: AUDIO_KEY_PREFIX }),
      );
      return new Set((out.Contents ?? []).map((o) => o.Key));
    };

    const run = async (step: FakeSttStep, quota: SttQuota = allow) => {
      const store = recordingStore();
      const pipeline = createTranscriptionPipeline({
        provider: createFakeSttProvider(step),
        model: 'fake',
        store,
        quota,
        timeoutMs: 200,
      });
      const outcome = await pipeline
        .transcribe({
          userId: `u-${randomUUID()}`,
          locale: 'nl-BE',
          audio: WEBM,
          contentType: 'audio/webm',
          vocabulary: { nicknames: [], localWords: [] },
        })
        .then(
          () => 'ok',
          (e: unknown) => (e instanceof TranscriptionError ? e.code : 'other'),
        );
      return { outcome, keys: store.keys };
    };

    /** Every version and delete marker under the key: none may remain (versioned buckets). */
    const versions = async (key: string) => {
      const out = await base.client.send(
        new ListObjectVersionsCommand({ Bucket: base.bucket, Prefix: key }),
      );
      return [...(out.Versions ?? []), ...(out.DeleteMarkers ?? [])].filter((v) => v.Key === key);
    };

    const expectGone = async (keys: string[]) => {
      const now = await listed();
      for (const key of keys) {
        expect(await exists(key), key).toBe(false);
        expect(now.has(key), key).toBe(false);
        expect(await versions(key), key).toEqual([]);
      }
    };

    it('stores the audio and deletes it after a transcript', async () => {
      const { outcome, keys } = await run({ result: {} });
      expect(outcome).toBe('ok');
      expect(keys).toHaveLength(1);
      await expectGone(keys);
    });

    it('deletes the audio when the engine fails', async () => {
      const { outcome, keys } = await run({ error: 'http-error' });
      expect(outcome).toBe('stt-failed');
      expect(keys).toHaveLength(1);
      await expectGone(keys);
    });

    it('deletes the audio when the engine times out', async () => {
      const { outcome, keys } = await run({ hang: true });
      expect(outcome).toBe('stt-timeout');
      expect(keys).toHaveLength(1);
      await expectGone(keys);
    });

    it('deletes the audio when the transcript fails validation', async () => {
      for (const step of [
        { result: { durationSeconds: 500 } },
        { result: { durationSeconds: null } },
        { result: { text: '' } },
      ]) {
        const { outcome, keys } = await run(step);
        expect(outcome).not.toBe('ok');
        expect(keys).toHaveLength(1);
        await expectGone(keys);
      }
    });

    it('deletes a put whose answer arrives after the time limit (no orphan)', async () => {
      const keys: string[] = [];
      const pipeline = createTranscriptionPipeline({
        provider: createFakeSttProvider({ result: {} }),
        model: 'fake',
        store: {
          // Written in S3, but the answer comes 200 ms late, after the 150 ms limit.
          put: async (key, bytes, type) => {
            keys.push(key);
            const stored = await base.put(key, bytes, type, {
              signal: new AbortController().signal,
            });
            await new Promise((resolve) => setTimeout(resolve, 200));
            return stored;
          },
          delete: (key, versionId) => base.delete(key, versionId),
        },
        quota: allow,
        storeTimeoutMs: 150,
      });
      const outcome = await pipeline
        .transcribe({
          userId: `u-${randomUUID()}`,
          locale: 'nl-BE',
          audio: WEBM,
          contentType: 'audio/webm',
          vocabulary: { nicknames: [], localWords: [] },
        })
        .then(
          () => 'ok',
          (e: unknown) => (e instanceof TranscriptionError ? e.code : 'other'),
        );
      expect(outcome).toBe('storage-failed');
      expect(keys).toHaveLength(1);
      await expectGone(keys);
    });

    it('stores nothing when the quota is used up', async () => {
      const before = await listed();
      const { outcome, keys } = await run({ result: {} }, deny);
      expect(outcome).toBe('quota-exceeded');
      expect(keys).toHaveLength(0);
      expect(await listed()).toEqual(before);
    });

    it('deletes the audio through the upload route, also when the engine fails', async () => {
      for (const step of [{ result: {} }, { error: 'unavailable' }] as FakeSttStep[]) {
        const store = recordingStore();
        const app = Fastify();
        registerSttRoutes(app, {
          service: createFakeAuthService({
            id: `u-${randomUUID()}`,
            email: 'x@example.org',
            emailVerified: true,
            locale: 'nl-BE',
            createdAt: new Date(0),
            lastLoginAt: null,
          }),
          publicUrl: PUBLIC_URL,
          voiceLocale: () => true,
          pipeline: createTranscriptionPipeline({
            provider: createFakeSttProvider(step),
            model: 'fake',
            store,
            quota: allow,
          }),
          vocabulary: async () => ({ nicknames: [], localWords: [] }),
        });
        const res = await app.inject({
          method: 'POST',
          url: STT_TRANSCRIPTIONS_PATH,
          headers: { origin: PUBLIC_URL, 'content-type': 'audio/webm' },
          payload: Buffer.from(WEBM),
        });
        expect(res.statusCode).toBe('error' in step ? 502 : 200);
        expect(store.keys).toHaveLength(1);
        await expectGone(store.keys);
      }
    });
  });
} else {
  describe.skip('STT audio in the dev S3 private bucket: PICTO_S3_ENDPOINT not set', () => {
    it('skipped', () => {});
  });
}
