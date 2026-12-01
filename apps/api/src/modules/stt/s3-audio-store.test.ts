// The S3 audio store passes the put's version ID to the delete (S-27 review), without S3: a
// fake client records the commands and answers like a versioned or unversioned bucket.
import { DeleteObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import type { S3Config } from '../../config.js';
import { createS3AudioStore } from './s3-audio-store.js';

const config: S3Config = {
  endpoint: 'http://127.0.0.1:59000',
  region: 'eu-west-1',
  accessKeyId: 'test',
  secretAccessKey: 'test',
  buckets: { symbols: 'symbols', private: 'private' },
};

function fakeClient(putVersionId: string | undefined) {
  const sent: { command: unknown; signal: AbortSignal | undefined }[] = [];
  const client = {
    async send(command: unknown, options?: { abortSignal?: AbortSignal }) {
      sent.push({ command, signal: options?.abortSignal });
      return command instanceof PutObjectCommand ? { VersionId: putVersionId } : {};
    },
  };
  // Only `send` is used by the store; the rest of S3Client is not needed here.
  return { client: client as unknown as S3Client, sent };
}

const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]);

describe('S3 audio store', () => {
  it('returns the version ID of the put and deletes exactly that version', async () => {
    const { client, sent } = fakeClient('3HL4kqtJlcpXroDTDmJ+rmSpXd3dIbrHY');
    const store = createS3AudioStore(config, client);
    const controller = new AbortController();
    const stored = await store.put('stt-audio/k', WEBM, 'audio/webm', {
      signal: controller.signal,
    });
    expect(stored).toEqual({ versionId: '3HL4kqtJlcpXroDTDmJ+rmSpXd3dIbrHY' });
    await store.delete('stt-audio/k', stored.versionId);

    const del = sent[1]?.command;
    expect(del).toBeInstanceOf(DeleteObjectCommand);
    expect((del as DeleteObjectCommand).input).toEqual({
      Bucket: 'private',
      Key: 'stt-audio/k',
      VersionId: '3HL4kqtJlcpXroDTDmJ+rmSpXd3dIbrHY',
    });
  });

  it.each([undefined, 'null'])('deletes the plain key when the put reports %s', async (v) => {
    const { client, sent } = fakeClient(v);
    const store = createS3AudioStore(config, client);
    const stored = await store.put('stt-audio/k', WEBM, 'audio/webm', {
      signal: new AbortController().signal,
    });
    expect(stored).toEqual({ versionId: null });
    await store.delete('stt-audio/k', stored.versionId);
    expect((sent[1]?.command as DeleteObjectCommand).input).toEqual({
      Bucket: 'private',
      Key: 'stt-audio/k',
      VersionId: undefined,
    });
  });

  it('passes the caller abort through to the put request', async () => {
    const { client, sent } = fakeClient(undefined);
    const store = createS3AudioStore(config, client);
    const controller = new AbortController();
    await store.put('stt-audio/k', WEBM, 'audio/webm', { signal: controller.signal });
    const signal = sent[0]?.signal;
    expect(signal?.aborted).toBe(false);
    controller.abort();
    expect(signal?.aborted).toBe(true);
  });
});
