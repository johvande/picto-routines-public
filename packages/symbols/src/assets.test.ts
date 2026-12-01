import { randomUUID } from 'node:crypto';
import { DeleteObjectsCommand, ListObjectsV2Command, PutObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, describe, expect, it } from 'vitest';
import { AssetConflictError, MemoryAssetStore, sha256Hex, type AssetStore } from './assets.js';
import { S3AssetStore, s3ConfigFromEnv } from './s3-assets.js';

const bytes = (text: string) => new TextEncoder().encode(text);

function contract(name: string, make: () => AssetStore, prefix: () => string) {
  describe(name, () => {
    it('writes a new object, then reports unchanged for the same bytes', async () => {
      const store = make();
      const key = `${prefix()}/a.svg`;
      const body = bytes('<svg/>');
      expect(await store.put(key, body, 'image/svg+xml')).toBe('written');
      expect(await store.put(key, body, 'image/svg+xml')).toBe('unchanged');
      expect(await store.sha256(key)).toBe(sha256Hex(body));
    });

    it('refuses to overwrite an object with different bytes (assets are immutable)', async () => {
      const store = make();
      const key = `${prefix()}/b.svg`;
      await store.put(key, bytes('<svg>1</svg>'), 'image/svg+xml');
      await expect(store.put(key, bytes('<svg>2</svg>'), 'image/svg+xml')).rejects.toThrow(
        AssetConflictError,
      );
    });

    it('returns undefined for a missing object', async () => {
      expect(await make().sha256(`${prefix()}/missing.svg`)).toBeUndefined();
    });
  });
}

contract(
  'MemoryAssetStore',
  () => new MemoryAssetStore(),
  () => 'test',
);

const s3 = s3ConfigFromEnv(process.env);
const runId = randomUUID();
if (s3) {
  // Live test against the dev stack's S3 store. Keys sit under a throwaway prefix.
  const prefix = `test-runs/${runId}`;
  contract(
    'S3AssetStore (live)',
    () => new S3AssetStore(s3),
    () => prefix,
  );
  it('treats an existing object without a recorded SHA-256 as a conflict, not a raw 412', async () => {
    const store = new S3AssetStore(s3);
    const key = `${prefix}/foreign.svg`;
    await store.client.send(
      new PutObjectCommand({ Bucket: store.bucket, Key: key, Body: '<svg/>' }),
    );
    await expect(store.put(key, bytes('<svg/>'), 'image/svg+xml')).rejects.toThrow(
      AssetConflictError,
    );
  });

  afterAll(async () => {
    const { client, bucket } = new S3AssetStore(s3);
    const listed = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix }));
    const keys = (listed.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
    if (keys.length > 0) {
      await client.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: keys } }));
    }
  });
} else {
  describe.skip('S3AssetStore (live): PICTO_S3_ENDPOINT not set', () => {
    it('skipped', () => {});
  });
}
