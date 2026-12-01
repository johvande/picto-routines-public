import { describe, expect, it } from 'vitest';
import { memoryAccountsDatabase } from './better-auth.js';
import { ChildNotFoundError, childProfileStore } from './children.js';
import { memoryPhotoFiles, photoObjectKey } from './photo-files.js';
import { MAX_PHOTOS_PER_CHILD, PhotoMissingError, createPhotoService } from './photo-service.js';
import { createPhotoUrlSigner } from './photo-urls.js';
import { photoMetadataStore } from './photos.js';
import { pngWithText as testPng } from './test-support/photos.js';

async function setup() {
  const db = memoryAccountsDatabase();
  const database = { kind: 'memory' as const, db };
  const children = childProfileStore(database);
  const lukas = await children.create('parent-a', { nickname: 'Lukas', ageBand: null });
  const mira = await children.create('parent-a', { nickname: 'Mira', ageBand: null });
  const files = memoryPhotoFiles({ versioned: true });
  const signer = createPhotoUrlSigner('a-test-secret-that-is-long-enough-1234');
  const metadata = photoMetadataStore(database);
  const service = createPhotoService({ children, metadata, files, signer, log: () => undefined });
  return {
    children,
    service,
    files,
    metadata,
    signer,
    a: { accountId: 'parent-a', childId: lukas.id },
    a2: { accountId: 'parent-a', childId: mira.id },
  };
}

const query = (url: string) => Object.fromEntries(new URL(url, 'http://x').searchParams);

describe('photo service', () => {
  it('stores the checked photo without metadata under a random key and signs a URL', async () => {
    const { service, files, a } = await setup();
    const out = await service.upload(a, testPng(), 'image/png');
    if (!('photo' in out)) throw new Error(out.refused);
    expect(out.photo).toMatchObject({ width: 32, height: 32 });
    const stored = files.objects.get(photoObjectKey(out.photo.id));
    expect(stored?.contentType).toBe('image/png');
    expect(Buffer.from(stored?.bytes ?? []).includes('home address')).toBe(false);
    expect(photoObjectKey(out.photo.id)).toBe(`photos/${out.photo.id}`);
    const { e, s } = query(out.photo.url);
    const file = await service.file(out.photo.id, e, s);
    expect(file).toMatchObject({ contentType: 'image/png' });
    expect(file !== 'invalid-signature' && file !== 'not-found' && file.bytes).toEqual(
      stored?.bytes,
    );
  });

  it('refuses a broken image and stores nothing', async () => {
    const { service, files, a } = await setup();
    expect(await service.upload(a, Buffer.from('not an image'), 'image/png')).toEqual({
      refused: 'unsupported-image',
    });
    expect(files.objects.size).toBe(0);
  });

  it('refuses another parent child before storing anything', async () => {
    const { service, files, a } = await setup();
    await expect(
      service.upload({ ...a, accountId: 'parent-b' }, testPng(), 'image/png'),
    ).rejects.toBeInstanceOf(ChildNotFoundError);
    expect(files.objects.size).toBe(0);
  });

  it('refuses a photo over the limit per child', async () => {
    const { service, metadata, a } = await setup();
    for (let i = 0; i < MAX_PHOTOS_PER_CHILD; i += 1) {
      await metadata.insert(a, {
        id: crypto.randomUUID(),
        contentType: 'image/png',
        width: 32,
        height: 32,
        byteSize: 1,
        objectVersion: null,
      });
    }
    expect(await service.upload(a, testPng(), 'image/png')).toEqual({ refused: 'photo-limit' });
  });

  it('deletes the stored file when the record cannot be written', async () => {
    const { children, files, metadata, signer, a } = await setup();
    const failing = createPhotoService({
      children,
      metadata: { ...metadata, insert: () => Promise.reject(new Error('db down')) },
      files,
      signer,
      log: () => undefined,
    });
    await expect(failing.upload(a, testPng(), 'image/png')).rejects.toThrow();
    expect(files.objects.size).toBe(0);
  });

  it('logs a failed delete of that file by error class only, and rethrows the record error', async () => {
    const { children, files, metadata, signer, a } = await setup();
    const lines: string[] = [];
    const failing = createPhotoService({
      children,
      metadata: { ...metadata, insert: () => Promise.reject(new Error('db down')) },
      files: { ...files, delete: () => Promise.reject(new RangeError('photos/secret-key')) },
      signer,
      log: (line) => lines.push(line),
    });
    await expect(failing.upload(a, testPng(), 'image/png')).rejects.toThrow('db down');
    expect(lines).toEqual([
      'accounts: photo file delete after a failed upload failed (RangeError)',
    ]);
  });

  it('deletes the bucket objects of the given records, each version exactly (S-33)', async () => {
    const { service, files } = await setup();
    await service.deleteFiles([
      { id: 'p1', objectVersion: 'v7' },
      { id: 'p2', objectVersion: null },
    ]);
    expect(files.deletes).toEqual([
      { key: photoObjectKey('p1'), versionId: 'v7' },
      { key: photoObjectKey('p2'), versionId: null },
    ]);
  });

  it('lists, owns and signs only the child own photos', async () => {
    const { service, a, a2 } = await setup();
    const one = await service.upload(a, testPng(), 'image/png');
    const two = await service.upload(a2, testPng(), 'image/png');
    if (!('photo' in one) || !('photo' in two)) throw new Error('refused');
    expect((await service.list(a)).map((p) => p.id)).toEqual([one.photo.id]);
    expect(await service.owns(a, one.photo.id)).toBe(true);
    expect(await service.owns(a, two.photo.id)).toBe(false);
    const urls = await service.urls(a, [one.photo.id, two.photo.id, 'not-a-uuid']);
    expect(urls.map((u) => u.photoId)).toEqual([one.photo.id]);
  });

  it('removes the file version and the record; the file URL then answers not found', async () => {
    const { service, files, a } = await setup();
    const out = await service.upload(a, testPng(), 'image/png');
    if (!('photo' in out)) throw new Error(out.refused);
    const { e, s } = query(out.photo.url);
    expect(await service.remove(a, out.photo.id)).toBe(true);
    expect(files.objects.size).toBe(0);
    expect(files.deletes).toEqual([{ key: photoObjectKey(out.photo.id), versionId: 'v1' }]);
    expect(await service.file(out.photo.id, e, s)).toBe('not-found');
    expect(await service.remove(a, out.photo.id)).toBe(false);
  });

  it('deletes the child stored PDFs before the photo, which they may print (S-25)', async () => {
    const { children, files, metadata, signer, a } = await setup();
    const order: string[] = [];
    const service = createPhotoService({
      children,
      metadata,
      files: {
        ...files,
        delete: (key, version) => {
          order.push('photo');
          return files.delete(key, version);
        },
      },
      signer,
      pdfs: {
        removeChildPdfs: (key) => {
          order.push(`pdfs:${key.childId}`);
          return Promise.resolve();
        },
      },
      log: () => undefined,
    });
    const out = await service.upload(a, testPng(), 'image/png');
    if (!('photo' in out)) throw new Error(out.refused);
    expect(await service.remove(a, out.photo.id)).toBe(true);
    expect(order).toEqual([`pdfs:${a.childId}`, 'photo']);
    // An unknown photo deletes no PDF.
    expect(await service.remove(a, out.photo.id)).toBe(false);
    expect(order).toHaveLength(2);
  });

  it('refuses a file request with a bad signature', async () => {
    const { service, a } = await setup();
    const out = await service.upload(a, testPng(), 'image/png');
    if (!('photo' in out)) throw new Error(out.refused);
    const { e } = query(out.photo.url);
    expect(await service.file(out.photo.id, e, 'AAAA')).toBe('invalid-signature');
  });

  it('serves photos to the renderer and names a missing one', async () => {
    const { service, a } = await setup();
    const out = await service.upload(a, testPng(), 'image/png');
    if (!('photo' in out)) throw new Error(out.refused);
    expect(await service.renderAsset(out.photo.id)).toMatchObject({ format: 'png' });
    await service.remove(a, out.photo.id);
    await expect(service.renderAsset(out.photo.id)).rejects.toMatchObject({
      name: 'PhotoMissingError',
      code: 'photo-missing',
    });
    expect(new PhotoMissingError().message).not.toContain(out.photo.id);
  });

  it('deletes the files of one child, or of the whole account, and exports the files', async () => {
    const { service, files, a, a2 } = await setup();
    await service.upload(a, testPng(), 'image/png');
    await service.upload(a2, testPng(), 'image/png');
    expect((await service.exportFiles(a.accountId)).map((f) => f.contentType)).toEqual([
      'image/png',
      'image/png',
    ]);
    await service.deleteChildFiles(a);
    expect(files.objects.size).toBe(1);
    await service.deleteAccountFiles(a.accountId);
    expect(files.objects.size).toBe(0);
  });
});
