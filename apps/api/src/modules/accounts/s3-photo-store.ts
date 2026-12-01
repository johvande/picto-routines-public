// Parent photo objects in the private bucket (BE-05, S-26): the PhotoFileStore of
// photo-files.ts on S3. Only the private bucket is ever used; the symbol bucket may be public.
import {
  DeleteObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import type { S3Config } from '../../config.js';
import type { PhotoFileStore } from './photo-files.js';

/** Time limit per S3 request. */
export const S3_PHOTO_REQUEST_TIMEOUT_MS = 10_000;

export function createS3PhotoStore(config: S3Config, client?: S3Client): PhotoFileStore {
  const bucket = config.buckets.private;
  const s3 =
    client ??
    new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  const limit = () => ({ abortSignal: AbortSignal.timeout(S3_PHOTO_REQUEST_TIMEOUT_MS) });
  const version = (versionId: string | null) => versionId ?? undefined;

  return {
    async put(key, bytes, contentType) {
      const out = await s3.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType }),
        limit(),
      );
      // `null` is what S3 reports for an unversioned or suspended bucket.
      return { versionId: out.VersionId && out.VersionId !== 'null' ? out.VersionId : null };
    },
    async get(key, versionId) {
      try {
        const out = await s3.send(
          new GetObjectCommand({ Bucket: bucket, Key: key, VersionId: version(versionId) }),
          limit(),
        );
        return out.Body ? await out.Body.transformToByteArray() : null;
      } catch (error) {
        if (error instanceof NoSuchKey) return null;
        throw error;
      }
    },
    async delete(key, versionId) {
      await s3.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: key, VersionId: version(versionId) }),
        limit(),
      );
    },
  };
}
