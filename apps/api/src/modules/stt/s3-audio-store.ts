// Audio objects in the private bucket (BE-05, STT-03). Only the transcription pipeline writes
// here, under `stt-audio/<random UUID>`, and deletes each object right after transcription.
import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { S3Config } from '../../config.js';

/** Time limit per S3 request; the pipeline also limits each call (packages/stt). */
export const S3_AUDIO_REQUEST_TIMEOUT_MS = 10_000;

/** The AudioStore of packages/stt, by shape (S05-11). */
export interface S3AudioStore {
  /** Stops the request when `signal` aborts. Returns the version ID on a versioned bucket. */
  put(
    key: string,
    bytes: Uint8Array,
    contentType: string,
    options: { signal: AbortSignal },
  ): Promise<{ versionId: string | null }>;
  /**
   * Deletes exactly `versionId`, or the plain key when it is null. Succeeds for an object
   * that does not exist (S3 DeleteObject semantics).
   */
  delete(key: string, versionId: string | null): Promise<void>;
  readonly client: S3Client;
  readonly bucket: string;
}

export function createS3AudioStore(config: S3Config, client?: S3Client): S3AudioStore {
  const bucket = config.buckets.private;
  const s3 =
    client ??
    new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  const limit = (signal?: AbortSignal) => {
    const timeout = AbortSignal.timeout(S3_AUDIO_REQUEST_TIMEOUT_MS);
    return { abortSignal: signal ? AbortSignal.any([timeout, signal]) : timeout };
  };

  return {
    client: s3,
    bucket,
    async put(key, bytes, contentType, { signal }) {
      const out = await s3.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType }),
        limit(signal),
      );
      // On a versioned bucket a plain delete only adds a delete marker and keeps the audio as
      // an older version, so the pipeline deletes the version this put wrote by its ID.
      // `null` is what S3 reports for an unversioned or suspended bucket.
      return { versionId: out.VersionId && out.VersionId !== 'null' ? out.VersionId : null };
    },
    async delete(key, versionId) {
      await s3.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: key, VersionId: versionId ?? undefined }),
        limit(),
      );
    },
  };
}
