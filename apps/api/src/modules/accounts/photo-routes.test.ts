// Photo routes (S-26): upload, list, delete and the signed file URL. In-memory stores and a
// memory bucket; pg-photos.test.ts covers the PostgreSQL store.
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from './auth-service.js';
import { createFakeAuthService } from './auth-service.js';
import { memoryAccountsDatabase } from './better-auth.js';
import { CHILD_CONSENT_WORDING_VERSION, childProfileStore } from './children.js';
import { memoryPhotoFiles, photoObjectKey } from './photo-files.js';
import { PHOTOS_PATH, registerPhotoRoutes, registerPhotosUnavailable } from './photo-routes.js';
import { PHOTO_MAX_BYTES, createPhotoService } from './photo-service.js';
import { createPhotoUrlSigner } from './photo-urls.js';
import { photoMetadataStore } from './photos.js';
import { pngWithText, testPng } from './test-support/photos.js';

const PUBLIC_URL = 'http://localhost:5173';
const user = (id: string): AuthUser => ({
  id,
  email: `${id}@example.org`,
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
});

const CHILD_ID_OF_NOBODY = '00000000-0000-4000-8000-000000000000';

async function setup(options: { login?: AuthUser | null; consent?: boolean | 'outdated' } = {}) {
  const db = memoryAccountsDatabase();
  const database = { kind: 'memory' as const, db };
  const children = childProfileStore(database);
  const child = await children.create('parent-a', { nickname: 'Lukas', ageBand: null });
  if (options.consent === 'outdated') {
    // Consent to an older wording: the routine consent gate refuses, the parent's own data stays theirs.
    await children.recordConsent('parent-a', child.id, 'an-older-wording', 'nl');
  } else if (options.consent !== false) {
    await children.recordConsent('parent-a', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
  }
  const files = memoryPhotoFiles();
  const photos = createPhotoService({
    children,
    metadata: photoMetadataStore(database),
    files,
    signer: createPhotoUrlSigner('a-test-secret-that-is-long-enough-1234'),
    log: () => undefined,
  });
  const app = Fastify();
  registerPhotoRoutes(app, {
    service: createFakeAuthService(options.login === undefined ? user('parent-a') : options.login),
    children,
    photos,
    publicUrl: PUBLIC_URL,
  });
  await app.ready();
  const base = PHOTOS_PATH.replace(':childId', child.id);
  return { app, files, photos, base, childId: child.id };
}

const upload = (
  app: Awaited<ReturnType<typeof setup>>['app'],
  url: string,
  body: Buffer,
  headers: Record<string, string> = {},
) =>
  app.inject({
    method: 'POST',
    url,
    headers: { origin: PUBLIC_URL, 'content-type': 'image/png', ...headers },
    payload: body,
  });

describe('photo routes', () => {
  it('stores an upload without its metadata and answers a signed URL', async () => {
    const { app, files, base } = await setup();
    const res = await upload(app, base, pngWithText());
    expect(res.statusCode).toBe(201);
    const { photo } = res.json<{ photo: { id: string; url: string; expiresAt: string } }>();
    expect(Object.keys(photo).sort()).toEqual([
      'createdAt',
      'expiresAt',
      'height',
      'id',
      'url',
      'width',
    ]);
    expect(
      Buffer.from(files.objects.get(photoObjectKey(photo.id))?.bytes ?? []).includes(
        'home address',
      ),
    ).toBe(false);

    const file = await app.inject({ method: 'GET', url: photo.url });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['cache-control']).toBe('private, no-store');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(file.headers['content-disposition']).toBe('inline');
    expect(file.rawPayload).toEqual(
      Buffer.from(files.objects.get(photoObjectKey(photo.id))?.bytes ?? []),
    );
  });

  it('refuses before reading the body: Origin, login, consent, own child', async () => {
    const noLogin = await setup({ login: null });
    expect((await upload(noLogin.app, noLogin.base, testPng())).statusCode).toBe(401);
    const noConsent = await setup({ consent: false });
    expect((await upload(noConsent.app, noConsent.base, testPng())).json()).toEqual({
      error: 'consent-required',
    });
    const other = await setup({ login: user('parent-b') });
    expect((await upload(other.app, other.base, testPng())).statusCode).toBe(404);
    const { app, base, files } = await setup();
    const res = await upload(app, base, testPng(), { origin: 'https://evil.example' });
    expect(res.statusCode).toBe(403);
    expect(files.objects.size).toBe(0);
  });

  it('refuses another type, a body that is not the image it claims, and a large body', async () => {
    const { app, base, files } = await setup();
    const gif = await upload(app, base, Buffer.from('GIF89a'), { 'content-type': 'image/gif' });
    expect(gif.statusCode).toBe(415);
    expect(gif.json()).toEqual({ error: 'unsupported-image' });
    const fake = await upload(app, base, Buffer.from('not a png at all'));
    expect(fake.statusCode).toBe(415);
    expect(fake.json()).toEqual({ error: 'unsupported-image' });
    const big = await upload(app, base, Buffer.alloc(PHOTO_MAX_BYTES + 1));
    expect(big.statusCode).toBe(413);
    expect(big.json()).toEqual({ error: 'photo-too-large' });
    const small = await upload(app, base, testPng(8, 8));
    expect(small.statusCode).toBe(422);
    expect(small.json()).toEqual({ error: 'image-size' });
    expect(files.objects.size).toBe(0);
  });

  it('lists the photos with fresh URLs and deletes one', async () => {
    const { app, base, files } = await setup();
    const { photo } = (await upload(app, base, testPng())).json<{
      photo: { id: string; url: string };
    }>();
    const list = await app.inject({ method: 'GET', url: base });
    expect(list.statusCode).toBe(200);
    expect(list.headers['cache-control']).toBe('private, no-store');
    expect(list.json<{ photos: { id: string }[] }>().photos.map((p) => p.id)).toEqual([photo.id]);

    const noOrigin = await app.inject({ method: 'DELETE', url: `${base}/${photo.id}` });
    expect(noOrigin.statusCode).toBe(403);
    const del = await app.inject({
      method: 'DELETE',
      url: `${base}/${photo.id}`,
      headers: { origin: PUBLIC_URL },
    });
    expect(del.statusCode).toBe(204);
    expect(files.objects.size).toBe(0);
    expect((await app.inject({ method: 'GET', url: photo.url })).statusCode).toBe(404);
    const again = await app.inject({
      method: 'DELETE',
      url: `${base}/${photo.id}`,
      headers: { origin: PUBLIC_URL },
    });
    expect(again.statusCode).toBe(404);
    expect(again.json()).toEqual({ error: 'photo-not-found' });
  });

  it('lists and deletes photos without consent to the current wording (PRV-05)', async () => {
    const { app, base, files, photos, childId } = await setup({ consent: 'outdated' });
    expect((await upload(app, base, testPng())).json()).toEqual({ error: 'consent-required' });
    const out = await photos.upload({ accountId: 'parent-a', childId }, testPng(), 'image/png');
    if (!('photo' in out)) throw new Error('upload refused');
    const list = await app.inject({ method: 'GET', url: base });
    expect(list.statusCode).toBe(200);
    expect(list.json<{ photos: { id: string }[] }>().photos.map((p) => p.id)).toEqual([
      out.photo.id,
    ]);
    const del = await app.inject({
      method: 'DELETE',
      url: `${base}/${out.photo.id}`,
      headers: { origin: PUBLIC_URL },
    });
    expect(del.statusCode).toBe(204);
    expect(files.objects.size).toBe(0);
  });

  it('refuses list and delete for another parent, without a login or Origin', async () => {
    const other = await setup({ login: user('parent-b') });
    expect((await other.app.inject({ method: 'GET', url: other.base })).statusCode).toBe(404);
    const del = (app: typeof other.app, url: string, origin = PUBLIC_URL) =>
      app.inject({ method: 'DELETE', url, headers: { origin } });
    expect((await del(other.app, `${other.base}/${CHILD_ID_OF_NOBODY}`)).statusCode).toBe(404);
    const noLogin = await setup({ login: null });
    expect((await noLogin.app.inject({ method: 'GET', url: noLogin.base })).statusCode).toBe(401);
    const own = await setup();
    const res = await del(own.app, `${own.base}/${CHILD_ID_OF_NOBODY}`, 'https://evil.example');
    expect(res.statusCode).toBe(403);
  });

  it('refuses a file URL with a changed signature or none', async () => {
    const { app, base } = await setup();
    const { photo } = (await upload(app, base, testPng())).json<{ photo: { url: string } }>();
    const tampered = photo.url.replace(/s=./, (m) => (m === 's=A' ? 's=B' : 's=A'));
    for (const url of [tampered, photo.url.split('?')[0] ?? '']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'invalid-signature' });
    }
  });

  it('answers 503 on every route without photo storage', async () => {
    const app = Fastify();
    registerPhotosUnavailable(app);
    for (const [method, url] of [
      ['GET', '/v1/children/x/photos'],
      ['POST', '/v1/children/x/photos'],
      ['DELETE', '/v1/children/x/photos/y'],
      ['GET', '/v1/photo-files/y'],
    ] as const) {
      const res = await app.inject({
        method,
        url,
        headers: { 'content-type': 'image/png' },
        payload: testPng(),
      });
      expect(res.statusCode, `${method} ${url}`).toBe(503);
      expect(res.json()).toEqual({ error: 'photos-unavailable' });
    }
  });
});
