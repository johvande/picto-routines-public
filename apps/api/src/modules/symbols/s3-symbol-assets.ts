// Symbol images for the renderer (packages/renderer `RenderAssets.symbolAsset`, S24-2, S25-1):
// read from the symbol bucket (BE-05), where `symbols:import` put them. A symbol record's
// `asset.path` is `symbols/<key>`; only that prefix is read, so a path can never reach the
// private bucket. Nothing is fetched from outside at render time (CLAUDE.md section 10).
import { GetObjectCommand, NoSuchKey, S3Client } from '@aws-sdk/client-s3';
import type { S3Config } from '../../config.js';

/** Time limit per S3 request, like the photo store. */
export const S3_SYMBOL_REQUEST_TIMEOUT_MS = 10_000;

const PREFIX = 'symbols/';

/** The asset is not in the symbol bucket, or the path is not a symbol asset path. */
export class SymbolAssetMissingError extends Error {
  override name = 'SymbolAssetMissingError';
  constructor() {
    // The path names a set and a symbol only, but keep the message fixed like the others.
    super('symbol asset missing');
  }
}

export interface SymbolAssets {
  symbolAsset(path: string): Promise<Uint8Array>;
}

export function createS3SymbolAssets(config: S3Config, client?: S3Client): SymbolAssets {
  const bucket = config.buckets.symbols;
  const s3 =
    client ??
    new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  return {
    async symbolAsset(path) {
      const key = path.startsWith(PREFIX) ? path.slice(PREFIX.length) : '';
      if (key === '' || key.split('/').some((part) => part === '' || part === '..')) {
        throw new SymbolAssetMissingError();
      }
      try {
        const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }), {
          abortSignal: AbortSignal.timeout(S3_SYMBOL_REQUEST_TIMEOUT_MS),
        });
        if (!out.Body) throw new SymbolAssetMissingError();
        return await out.Body.transformToByteArray();
      } catch (error) {
        if (error instanceof NoSuchKey) throw new SymbolAssetMissingError();
        throw error;
      }
    },
  };
}
