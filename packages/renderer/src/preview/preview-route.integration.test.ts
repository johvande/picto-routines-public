// S-24 end to end without a browser: the API routines module's edit and preview routes with
// the real renderer and rasteriser on the test symbol set. A layout edit stores a new
// version, and the preview of that version is pages of its real PDF.
// The test lives here because the API cannot type-check this package's source (S05-11); it
// imports the API modules by relative path, like the retrieval S-22 integration test. Run
// with `pnpm turbo run test --force` (S21-8 d).
import { randomUUID } from 'node:crypto';
import type { Routine } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../../../apps/api/src/app.js';
import {
  CHILD_CONSENT_WORDING_VERSION,
  childProfileStore,
  createFakeAuthService,
  memoryAccountsDatabase,
  routineVersionStore,
  type AuthUser,
} from '../../../../apps/api/src/modules/accounts/index.js';
import { createRenderer } from '../render/renderer.js';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary } from '../testing/fixture-library.js';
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

function pngSize(png: Buffer): { width: number; height: number } {
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

interface PreviewAnswer {
  version: number;
  pageCount: number;
  pages: string[];
}

describe('layout edit and preview through the API routes (S-24)', () => {
  let engine: TypstEngine;
  let app: ReturnType<typeof buildApp>;
  let base: string;

  beforeAll(async () => {
    const lib = await loadTestLibrary();
    engine = await createTypstEngine();
    const db = memoryAccountsDatabase();
    const children = childProfileStore({ kind: 'memory', db });
    const child = await children.create(parent.id, { nickname: 'Lukas', ageBand: null });
    await children.recordConsent(parent.id, child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    const versions = routineVersionStore({ kind: 'memory', db });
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
    app = buildApp({
      routines: {
        service: createFakeAuthService(parent),
        children,
        publicUrl: PUBLIC_URL,
        textLocale: () => true,
        drafts: { create: unused },
        symbolViews: { describe: async () => [] },
        memory: { remember: unused, check: unused },
        symbolUse: { usable: async () => false },
        versions,
        preview: createRoutinePreview({ renderer: createRenderer({ ...lib, engine }) }),
      },
    });
    base = `/v1/children/${child.id}/routines/${routineId}`;
  });
  afterAll(() => engine.close());

  const preview = (version: number) =>
    app.inject({ method: 'GET', url: `${base}/preview?version=${version}` });
  const setLayout = (baseVersion: number, layout: object) =>
    app.inject({
      method: 'POST',
      url: `${base}/versions`,
      headers: { origin: PUBLIC_URL },
      payload: { baseVersion, edit: { op: 'set-layout', layout } },
    });

  it('previews version 1 as A4 portrait pages of the real PDF', async () => {
    const res = await preview(1);
    expect(res.statusCode).toBe(200);
    const body = res.json<PreviewAnswer>();
    expect(body.pages).toHaveLength(body.pageCount);
    expect(pngSize(Buffer.from(body.pages[0]!, 'base64'))).toEqual({ width: 794, height: 1123 });
  });

  it('stores Letter landscape as version 2 and previews it at that size', async () => {
    const edit = await setLayout(1, {
      template: 'horizontal-row',
      paper: { size: 'Letter', orientation: 'landscape' },
      options: { cutLines: false },
    });
    expect(edit.statusCode).toBe(201);
    const res = await preview(2);
    expect(res.statusCode).toBe(200);
    const page = Buffer.from(res.json<PreviewAnswer>().pages[0]!, 'base64');
    expect(pngSize(page)).toEqual({ width: 1056, height: 816 });
  });

  it('answers 422 paper-too-small for now/next on A5 portrait', async () => {
    const edit = await setLayout(2, {
      template: 'now-next',
      paper: { size: 'A5', orientation: 'portrait' },
      options: {},
    });
    expect(edit.statusCode).toBe(201);
    const res = await preview(3);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: 'render-refused', reason: 'paper-too-small' });
  });
});
