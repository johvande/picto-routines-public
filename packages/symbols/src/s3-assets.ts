import {
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { AssetConflictError, sha256Hex, type AssetStore } from './assets.js';

export interface S3AssetConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

/** Same PICTO_S3_* variables as apps/api/src/config.ts. Undefined when not configured. */
export function s3ConfigFromEnv(
  env: Record<string, string | undefined>,
): S3AssetConfig | undefined {
  const get = (key: string) => env[key]?.trim() || undefined;
  const endpoint = get('PICTO_S3_ENDPOINT');
  const accessKeyId = get('PICTO_S3_ACCESS_KEY_ID');
  const secretAccessKey = get('PICTO_S3_SECRET_ACCESS_KEY');
  if (!endpoint || !accessKeyId || !secretAccessKey) return undefined;
  return {
    endpoint,
    region: get('PICTO_S3_REGION') ?? 'us-east-1',
    accessKeyId,
    secretAccessKey,
    bucket: get('PICTO_S3_BUCKET_SYMBOLS') ?? 'symbols',
  };
}

const SHA_METADATA = 'sha256';

/** Symbol bucket on any S3-compatible store. The SHA-256 is kept in object metadata. */
export class S3AssetStore implements AssetStore {
  readonly client: S3Client;
  readonly bucket: string;

  constructor(config: S3AssetConfig) {
    this.bucket = config.bucket;
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  }

  async sha256(key: string): Promise<string | undefined> {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return head.Metadata?.[SHA_METADATA];
    } catch (error) {
      if (error instanceof NotFound) return undefined;
      if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)
        return undefined;
      throw error;
    }
  }

  async put(key: string, body: Uint8Array, contentType: string) {
    const sha256 = sha256Hex(body);
    const existing = await this.sha256(key);
    if (existing !== undefined) {
      if (existing !== sha256) throw new AssetConflictError(key);
      return 'unchanged' as const;
    }
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          Metadata: { [SHA_METADATA]: sha256 },
          // Refuse to replace an object that appeared since the check (immutable assets).
          IfNoneMatch: '*',
        }),
      );
    } catch (error) {
      if (!(error instanceof S3ServiceException) || error.$metadata.httpStatusCode !== 412)
        throw error;
      // The object exists: written by a concurrent import, or without our SHA-256 metadata.
      if ((await this.sha256(key)) === sha256) return 'unchanged' as const;
      throw new AssetConflictError(key);
    }
    return 'written' as const;
  }
}
