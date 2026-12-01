// S-26 end to end without a browser: a parent uploads a photo through the API photo route, puts
// it on a step with a `set-photo` edit, and the preview prints it from the private bucket with
// the real renderer. A deleted photo answers `photo-missing`. Lives here for the same reason as
// preview-route.integration.test.ts (S05-11).
import { randomUUID } from 'node:crypto';
import type { Routine } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../../../apps/api/src/app.js';
import {
  CHILD_CONSENT_WORDING_VERSION,
  childProfileStore,
  createFakeAuthService,
  createPhotoService,
  createPhotoUrlSigner,
  memoryAccountsDatabase,
  memoryPhotoFiles,
  photoMetadataStore,
  photoObjectKey,
  routineVersionStore,
  type AuthUser,
} from '../../../../apps/api/src/modules/accounts/index.js';
import { createRenderer } from '../render/renderer.js';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, testPhotoPng } from '../testing/fixture-library.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { createRoutinePreview } from './preview.js';

const PUBLIC_URL = 'http://localhost:5173';
const parent: AuthUser = {
  id: 'parent-a',
  email: 'parent-a@example.org',
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
};
const unused = () => Promise.reject(new Error('not used in this test'));
const headers = { origin: PUBLIC_URL };

describe('photo upload, set-photo edit and preview through the API (S-26)', () => {
  let engine: TypstEngine;
  let app: ReturnType<typeof buildApp>;
  let base: string;
  let photosBase: string;
  const files = memoryPhotoFiles();
  const printed: string[] = [];

  beforeAll(async () => {
    const lib = await loadTestLibrary();
    engine = await createTypstEngine();
    const db = memoryAccountsDatabase();
    const database = { kind: 'memory' as const, db };
    const children = childProfileStore(database);
    const child = await children.create(parent.id, { nickname: 'Lukas', ageBand: null });
    await children.recordConsent(parent.id, child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    const versions = routineVersionStore(database);
    const routineId = randomUUID();
    const ochtend: Routine = {
      ...lib.rebind(await loadExample('nl-BE-ochtend.routine.json')),
      id: routineId,
      childId: child.id,
    };
    await versions.create(
      { accountId: parent.id, childId: child.id, routineId },
      ochtend as unknown as Record<string, unknown>,
    );
    const photos = createPhotoService({
      children,
      metadata: photoMetadataStore(database),
      files,
      signer: createPhotoUrlSigner('a-test-secret-that-is-long-enough-1234'),
      log: () => undefined,
    });
    const service = createFakeAuthService(parent);
    const renderer = createRenderer({
      symbols: lib.symbols,
      engine,
      assets: {
        symbolAsset: (path) => lib.assets.symbolAsset(path),
        photo: async (id) => {
          printed.push(id);
          return photos.renderAsset(id);
        },
      },
    });
    app = buildApp({
      routines: {
        service,
        children,
        publicUrl: PUBLIC_URL,
        textLocale: () => true,
        drafts: { create: unused },
        symbolViews: { describe: async () => [] },
        memory: { check: unused, remember: unused },
        symbolUse: { usable: async () => false },
        versions,
        preview: createRoutinePreview({ renderer }),
        photos,
      },
      photos: { service, children, photos, publicUrl: PUBLIC_URL },
    });
    base = `/v1/children/${child.id}/routines/${routineId}`;
    photosBase = `/v1/children/${child.id}/photos`;
  });
  afterAll(() => engine.close());

  let photoId = '';

  it('uploads a photo, puts it on step 1 and prints it from the private bucket', async () => {
    const upload = await app.inject({
      method: 'POST',
      url: photosBase,
      headers: { ...headers, 'content-type': 'image/png' },
      payload: Buffer.from(testPhotoPng(4)),
    });
    expect(upload.statusCode).toBe(201);
    photoId = upload.json<{ photo: { id: string } }>().photo.id;
    expect(files.objects.has(photoObjectKey(photoId))).toBe(true);

    const edit = await app.inject({
      method: 'POST',
      url: `${base}/versions`,
      headers,
      payload: { baseVersion: 1, edit: { op: 'set-photo', stepId: 's1', photoId } },
    });
    expect(edit.statusCode).toBe(201);
    const answer = edit.json<{ photos: { photoId: string; url: string }[] }>();
    expect(answer.photos.map((p) => p.photoId)).toEqual([photoId]);
    const file = await app.inject({ method: 'GET', url: answer.photos[0]?.url ?? '' });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');

    const preview = await app.inject({ method: 'GET', url: `${base}/preview?version=2` });
    expect(preview.statusCode).toBe(200);
    expect(printed).toContain(photoId);
  });

  it('answers photo-missing once the photo is deleted', async () => {
    const del = await app.inject({ method: 'DELETE', url: `${photosBase}/${photoId}`, headers });
    expect(del.statusCode).toBe(204);
    const preview = await app.inject({ method: 'GET', url: `${base}/preview?version=2` });
    expect(preview.statusCode).toBe(422);
    expect(preview.json()).toEqual({ error: 'render-refused', reason: 'photo-missing' });
  });
});
