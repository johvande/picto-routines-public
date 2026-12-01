// The renderer reads symbol images from the symbol bucket only (BE-05, S24-2): a fake client
// records the commands (like s3-photo-store.test.ts).
import { GetObjectCommand, NoSuchKey, type S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import type { S3Config } from '../../config.js';
import { SymbolAssetMissingError, createS3SymbolAssets } from './s3-symbol-assets.js';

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
  // Only `send` is used by the reader.
  return { client: client as unknown as S3Client, sent };
}

describe('S3 symbol assets', () => {
  it('reads the asset path of a symbol record from the symbol bucket, never the private one', async () => {
    const { client, sent } = fakeClient(() => ({
      Body: { transformToByteArray: async () => PNG },
    }));
    const assets = createS3SymbolAssets(config, client);
    expect(await assets.symbolAsset('symbols/set-a/1.0.0/brush-teeth.png')).toEqual(PNG);
    expect(sent).toHaveLength(1);
    const command = sent[0] as GetObjectCommand;
    expect(command).toBeInstanceOf(GetObjectCommand);
    expect(command.input).toEqual({ Bucket: 'symbols', Key: 'set-a/1.0.0/brush-teeth.png' });
  });

  it('refuses a path outside symbols/ without asking the bucket', async () => {
    const { client, sent } = fakeClient(() => ({}));
    const assets = createS3SymbolAssets(config, client);
    for (const path of ['photos/x.png', 'symbols/../private/x.png', 'symbols/']) {
      await expect(assets.symbolAsset(path)).rejects.toBeInstanceOf(SymbolAssetMissingError);
    }
    expect(sent).toHaveLength(0);
  });

  it('answers SymbolAssetMissingError for a missing object', async () => {
    const { client } = fakeClient(() => {
      throw new NoSuchKey({ message: 'gone', $metadata: {} });
    });
    const assets = createS3SymbolAssets(config, client);
    await expect(assets.symbolAsset('symbols/set-a/1.0.0/x.png')).rejects.toBeInstanceOf(
      SymbolAssetMissingError,
    );
  });
});
