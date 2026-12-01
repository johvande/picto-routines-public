// Stored PDF routes (S-25): list, delete and the signed file URL. In-memory stores and a memory
// bucket; pg-routine-pdfs.test.ts covers the PostgreSQL store. Saving is the routines module's
// export route (routines/routes.test.ts).
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { AuthUser } from './auth-service.js';
import { createFakeAuthService } from './auth-service.js';
import { memoryAccountsDatabase } from './better-auth.js';
import { registerChildRoutes } from './children-routes.js';
import { childProfileStore } from './children.js';
import { PDFS_PATH, registerPdfRoutes, registerPdfsUnavailable } from './pdf-routes.js';
import { createRoutinePdfService } from './pdf-service.js';
import { createPdfUrlSigner } from './pdf-urls.js';
import { memoryPhotoFiles } from './photo-files.js';
import { routinePdfStore } from './routine-pdfs.js';

const PUBLIC_URL = 'http://localhost:5173';
const PDF = new TextEncoder().encode('%PDF-1.7\nfake\n%%EOF');
const user = (id: string): AuthUser => ({
  id,
  email: `${id}@example.org`,
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
});

async function setup(options: { login?: AuthUser | null } = {}) {
  const db = memoryAccountsDatabase();
  const database = { kind: 'memory' as const, db };
  const children = childProfileStore(database);
  // No consent: listing, deleting and reading the parent's own PDFs need none (PRV-05).
  const child = await children.create('parent-a', { nickname: 'Lukas', ageBand: null });
  const files = memoryPhotoFiles();
  const pdfs = createRoutinePdfService({
    children,
    metadata: routinePdfStore(database),
    files,
    signer: createPdfUrlSigner('a-test-secret-that-is-long-enough-1234'),
    log: () => undefined,
  });
  const key = { accountId: 'parent-a', childId: child.id };
  const { pdf } = await pdfs.save(key, {
    routineId: randomUUID(),
    version: 1,
    pdf: PDF,
    pageCount: 1,
  });
  const service = createFakeAuthService(
    options.login === undefined ? user('parent-a') : options.login,
  );
  const app = Fastify();
  registerPdfRoutes(app, { service, children, pdfs, publicUrl: PUBLIC_URL });
  registerChildRoutes(app, { service, store: children, publicUrl: PUBLIC_URL, pdfs });
  await app.ready();
  return { app, files, pdf, base: PDFS_PATH.replace(':childId', child.id), childId: child.id };
}

describe('stored PDF routes', () => {
  it('lists the child PDFs with signed URLs, never cached', async () => {
    const { app, base, pdf } = await setup();
    const res = await app.inject({ method: 'GET', url: base });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.json<{ pdfs: { id: string; url: string }[] }>().pdfs.map((p) => p.id)).toEqual([
      pdf.id,
    ]);
  });

  it('answers 401 without login and 404 for another parent', async () => {
    expect(
      (
        await (
          await setup({ login: null })
        ).app.inject({ method: 'GET', url: (await setup()).base })
      ).statusCode,
    ).toBe(401);
    const other = await setup({ login: user('parent-b') });
    expect((await other.app.inject({ method: 'GET', url: other.base })).statusCode).toBe(404);
  });

  it('deletes a PDF and its bucket object, with our Origin only', async () => {
    const { app, base, pdf, files } = await setup();
    const url = `${base}/${pdf.id}`;
    expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(403);
    expect(
      (await app.inject({ method: 'DELETE', url, headers: { origin: PUBLIC_URL } })).statusCode,
    ).toBe(204);
    expect(files.objects.size).toBe(0);
    expect(
      (await app.inject({ method: 'DELETE', url, headers: { origin: PUBLIC_URL } })).statusCode,
    ).toBe(404);
  });

  it('lists routine, version, date, page count and size', async () => {
    const { app, base, pdf } = await setup();
    const listed = (await app.inject({ method: 'GET', url: base })).json<{
      pdfs: {
        id: string;
        routineId: string;
        version: number;
        pageCount: number;
        byteSize: number;
        createdAt: string;
        url: string;
      }[];
    }>().pdfs[0];
    expect(listed).toMatchObject({
      id: pdf.id,
      routineId: pdf.routineId,
      version: pdf.version,
      pageCount: pdf.pageCount,
      byteSize: pdf.byteSize,
    });
    expect(listed?.createdAt).toEqual(expect.any(String));
    expect(listed?.url.startsWith(`/v1/pdf-files/${pdf.id}?`)).toBe(true);
  });

  it('does not delete another child PDF of the same parent', async () => {
    const db = memoryAccountsDatabase();
    const database = { kind: 'memory' as const, db };
    const children = childProfileStore(database);
    const lukas = await children.create('parent-a', { nickname: 'Lukas', ageBand: null });
    const anna = await children.create('parent-a', { nickname: 'Anna', ageBand: null });
    const files = memoryPhotoFiles();
    const pdfs = createRoutinePdfService({
      children,
      metadata: routinePdfStore(database),
      files,
      signer: createPdfUrlSigner('a-test-secret-that-is-long-enough-1234'),
      log: () => undefined,
    });
    const { pdf } = await pdfs.save(
      { accountId: 'parent-a', childId: lukas.id },
      { routineId: randomUUID(), version: 1, pdf: PDF, pageCount: 1 },
    );
    const app = Fastify();
    registerPdfRoutes(app, {
      service: createFakeAuthService(user('parent-a')),
      children,
      pdfs,
      publicUrl: PUBLIC_URL,
    });
    await app.ready();
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: `/v1/children/${anna.id}/pdfs/${pdf.id}`,
          headers: { origin: PUBLIC_URL },
        })
      ).statusCode,
    ).toBe(404);
    expect(files.objects.size).toBe(1);
    expect(
      (await pdfs.list({ accountId: 'parent-a', childId: lukas.id })).map((p) => p.id),
    ).toEqual([pdf.id]);
  });

  it('serves the PDF on its signed URL as a private, inert attachment', async () => {
    const { app, pdf } = await setup();
    const res = await app.inject({ method: 'GET', url: pdf.url });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['content-disposition']).toBe('inline; filename="routine.pdf"');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.rawPayload.equals(Buffer.from(PDF))).toBe(true);
    const forged = pdf.url.replace(/s=[^&]+/, 's=AAAA');
    expect((await app.inject({ method: 'GET', url: forged })).statusCode).toBe(403);
  });

  it('deletes the child PDF files before the child', async () => {
    const { app, files, childId } = await setup();
    const res = await app.inject({
      method: 'DELETE',
      url: `/v1/children/${childId}`,
      headers: { origin: PUBLIC_URL },
    });
    expect(res.statusCode).toBe(204);
    expect(files.objects.size).toBe(0);
  });

  it('answers 503 on every route without the private bucket', async () => {
    const app = Fastify();
    registerPdfsUnavailable(app);
    await app.ready();
    const base = PDFS_PATH.replace(':childId', randomUUID());
    expect((await app.inject({ method: 'GET', url: base })).statusCode).toBe(503);
    expect(
      (await app.inject({ method: 'GET', url: `/v1/pdf-files/${randomUUID()}` })).json(),
    ).toEqual({
      error: 'pdfs-unavailable',
    });
  });
});
