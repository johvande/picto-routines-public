// S-25 end to end without a browser: the API routines module's draft and export routes and the
// accounts module's stored PDF routes, with the real renderer on the test symbol set, the real
// PDF service and an in-memory private bucket. The draft port answers the Lukas example (the
// Ochtend routine) as the pipeline would; the model itself is not called here (open question
// S25-3). Measures typed input to downloaded PDF against the 60 s budget of criterion 3.
// The test lives here because the API cannot type-check this package's source (S05-11), like
// the S-24 preview integration test. Run with `pnpm turbo run test --force` (S21-8 d).
import { randomUUID } from 'node:crypto';
import type { Routine } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../../../apps/api/src/app.js';
import {
  CHILD_CONSENT_WORDING_VERSION,
  childProfileStore,
  createFakeAuthService,
  createPdfUrlSigner,
  createRoutinePdfService,
  memoryAccountsDatabase,
  memoryPhotoFiles,
  routinePdfStore,
  routineVersionStore,
  type AuthUser,
} from '../../../../apps/api/src/modules/accounts/index.js';
import { createRenderer } from '../render/renderer.js';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary } from '../testing/fixture-library.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { createRoutineExport } from './export.js';

const PUBLIC_URL = 'http://localhost:5173';
const LUKAS =
  'Ochtend voor Lukas: opstaan, plassen, aankleden, ontbijt, tanden poetsen, jas aan, fiets naar school';
const BUDGET_MS = 60_000;
const parent: AuthUser = {
  id: 'parent-a',
  email: 'parent-a@example.org',
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
};

const unused = () => Promise.reject(new Error('not used in this test'));

describe('typed input to stored and downloaded PDF through the API routes (S-25)', () => {
  let engine: TypstEngine;
  let app: ReturnType<typeof buildApp>;
  let childId: string;
  let files: ReturnType<typeof memoryPhotoFiles>;

  beforeAll(async () => {
    const lib = await loadTestLibrary();
    engine = await createTypstEngine();
    const db = memoryAccountsDatabase();
    const database = { kind: 'memory' as const, db };
    const children = childProfileStore(database);
    const child = await children.create(parent.id, { nickname: 'Lukas', ageBand: null });
    await children.recordConsent(parent.id, child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    childId = child.id;
    const ochtend = lib.rebind(await loadExample('nl-BE-ochtend.routine.json'));
    files = memoryPhotoFiles();
    const pdfs = createRoutinePdfService({
      children,
      metadata: routinePdfStore(database),
      files,
      signer: createPdfUrlSigner('a-test-secret-that-is-long-enough-1234'),
      log: () => undefined,
    });
    const service = createFakeAuthService(parent);
    app = buildApp({
      routines: {
        service,
        children,
        publicUrl: PUBLIC_URL,
        textLocale: () => true,
        drafts: {
          create: async (input) => ({
            routine: { ...ochtend, id: randomUUID(), childId: input.childId } as Routine,
            labelFlags: [],
          }),
        },
        symbolViews: { describe: async () => [] },
        memory: { remember: unused, check: unused },
        symbolUse: { usable: async () => false },
        versions: routineVersionStore(database),
        exporter: createRoutineExport({ renderer: createRenderer({ ...lib, engine }) }),
        pdfs,
      },
      pdfs: { service, children, pdfs, publicUrl: PUBLIC_URL },
    });
  });
  afterAll(() => engine.close());

  it(
    'drafts the Lukas example, exports it and downloads the same PDF within 60 s',
    async () => {
      const started = performance.now();
      const draft = await app.inject({
        method: 'POST',
        url: `/v1/children/${childId}/routines/drafts`,
        headers: { origin: PUBLIC_URL },
        payload: { text: LUKAS },
      });
      expect(draft.statusCode).toBe(200);
      const { routine, version } = draft.json<{ routine: { id: string }; version: number }>();

      const exported = await app.inject({
        method: 'POST',
        url: `/v1/children/${childId}/routines/${routine.id}/exports`,
        headers: { origin: PUBLIC_URL },
        payload: { version },
      });
      expect(exported.statusCode).toBe(201);
      const { pdf } = exported.json<{
        pdf: { url: string; byteSize: number; pageCount: number };
      }>();

      const download = await app.inject({ method: 'GET', url: pdf.url });
      const elapsed = performance.now() - started;
      expect(download.statusCode).toBe(200);
      expect(download.headers['content-type']).toBe('application/pdf');
      expect(download.rawPayload.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      expect(download.rawPayload.byteLength).toBe(pdf.byteSize);
      // Stored once in the private bucket, under a key without any routine or child ID.
      expect([...files.objects.keys()]).toEqual([expect.stringMatching(/^pdfs\/[0-9a-f-]{36}$/)]);
      expect(elapsed).toBeLessThan(BUDGET_MS);
      console.log(`S-25 draft-to-PDF through the API routes: ${Math.round(elapsed)} ms`);
      // The test time allows the whole budget, so a slow render fails the budget assertion
      // above, not the default 5 s test timeout. The Typst engine is created in beforeAll.
    },
    BUDGET_MS + 10_000,
  );
});
