// The S3 photo store writes to the private bucket only and deletes the version its put
// reported, without S3: a fake client records the commands (like s3-audio-store.test.ts).
import {
  DeleteObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import type { S3Config } from '../../config.js';
import { createS3PhotoStore } from './s3-photo-store.js';

const config: S3Config = {
  endpoint: 'http://127.0.0.1:59000',
  region: 'eu-west-1',
  accessKeyId: 'test',
  secretAccessKey: 'test',
  buckets: { symbols: 'symbols', private: 'private' },
};

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

function fakeClient(answer: (command: unknown) => unknown) {
  const sent: unknown[] = [];
  const client = {
    async send(command: unknown) {
      sent.push(command);
      return answer(command);
    },
  };
  // Only `send` is used by the store.
  return { client: client as unknown as S3Client, sent };
}

describe('S3 photo store', () => {
  it('puts into the private bucket, never the symbol bucket, and deletes that version', async () => {
    const { client, sent } = fakeClient((c) =>
      c instanceof PutObjectCommand ? { VersionId: 'v7' } : {},
    );
    const store = createS3PhotoStore(config, client);
    expect(await store.put('photos/k', PNG, 'image/png')).toEqual({ versionId: 'v7' });
    await store.delete('photos/k', 'v7');
    expect((sent[0] as PutObjectCommand).input).toMatchObject({
      Bucket: 'private',
      Key: 'photos/k',
      ContentType: 'image/png',
    });
    expect((sent[1] as DeleteObjectCommand).input).toEqual({
      Bucket: 'private',
      Key: 'photos/k',
      VersionId: 'v7',
    });
  });

  it('reads the bytes of a version', async () => {
    const { client, sent } = fakeClient(() => ({
      Body: { transformToByteArray: async () => PNG },
    }));
    const store = createS3PhotoStore(config, client);
    expect(await store.get('photos/k', 'v7')).toEqual(PNG);
    expect((sent[0] as GetObjectCommand).input).toEqual({
      Bucket: 'private',
      Key: 'photos/k',
      VersionId: 'v7',
    });
  });

  it('answers null for a missing object', async () => {
    const { client } = fakeClient(() => {
      throw new NoSuchKey({ message: 'missing', $metadata: {} });
    });
    expect(await createS3PhotoStore(config, client).get('photos/k', null)).toBeNull();
  });
});
