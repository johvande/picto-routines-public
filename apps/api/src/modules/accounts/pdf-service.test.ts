import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { memoryAccountsDatabase } from './better-auth.js';
import { ChildNotFoundError, childProfileStore } from './children.js';
import { PDF_MAX_BYTES, createRoutinePdfService, pdfObjectKey } from './pdf-service.js';
import { createPdfUrlSigner } from './pdf-urls.js';
import { memoryPhotoFiles } from './photo-files.js';
import { routinePdfStore } from './routine-pdfs.js';

// Stored PDFs (S-25): the bytes in the private bucket under `pdfs/<id>`, a record per routine
// version, signed short-lived URLs, and deletion and export with the child and the account.

const ROUTINE = randomUUID();
const PDF = new TextEncoder().encode('%PDF-1.7\nfake\n%%EOF');
const now = () => new Date('2026-11-01T08:00:00Z');

async function setup() {
  const db = memoryAccountsDatabase();
  const database = { kind: 'memory' as const, db };
  const children = childProfileStore(database);
  const lukas = await children.create('parent-a', { nickname: 'Lukas', ageBand: null });
  const mira = await children.create('parent-b', { nickname: 'Mira', ageBand: null });
  const files = memoryPhotoFiles({ versioned: true });
  const signer = createPdfUrlSigner('test-secret-that-is-long-enough-for-hkdf', { now });
  const metadata = routinePdfStore(database);
  const lines: string[] = [];
  const service = createRoutinePdfService({
    children,
    metadata,
    files,
    signer,
    log: (line) => lines.push(line),
  });
  return {
    files,
    metadata,
    lines,
    signer,
    service,
    a: { accountId: 'parent-a', childId: lukas.id },
    b: { accountId: 'parent-b', childId: mira.id },
  };
}

const query = (url: string) => {
  const params = new URL(url, 'http://x').searchParams;
  return { e: params.get('e'), s: params.get('s') };
};

describe('routine PDF service', () => {
  it('removes every stored PDF of one child, files and records, and no other', async () => {
    const { service, files, a, b } = await setup();
    await service.save(a, { routineId: ROUTINE, version: 1, pdf: PDF, pageCount: 1 });
    await service.save(a, { routineId: ROUTINE, version: 2, pdf: PDF, pageCount: 1 });
    const other = await service.save(b, { routineId: ROUTINE, version: 1, pdf: PDF, pageCount: 1 });
    await service.removeChildPdfs(a);
    expect(await service.list(a)).toEqual([]);
    expect([...files.objects.keys()]).toEqual([pdfObjectKey(other.pdf.id)]);
    expect(await service.list(b)).toHaveLength(1);
  });

  it('removes the stored PDFs of one routine, files then records, and no other (S-29)', async () => {
    const { service, files, a, b } = await setup();
    const otherRoutine = randomUUID();
    await service.save(a, { routineId: ROUTINE, version: 1, pdf: PDF, pageCount: 1 });
    await service.save(a, { routineId: ROUTINE, version: 2, pdf: PDF, pageCount: 1 });
    const kept = await service.save(a, {
      routineId: otherRoutine,
      version: 1,
      pdf: PDF,
      pageCount: 1,
    });
    const theirs = await service.save(b, {
      routineId: ROUTINE,
      version: 1,
      pdf: PDF,
      pageCount: 1,
    });
    expect(await service.removeRoutinePdfs(a, ROUTINE)).toBe(2);
    expect((await service.list(a)).map((p) => p.id)).toEqual([kept.pdf.id]);
    expect([...files.objects.keys()].sort()).toEqual(
      [pdfObjectKey(kept.pdf.id), pdfObjectKey(theirs.pdf.id)].sort(),
    );
    expect(await service.removeRoutinePdfs(a, ROUTINE)).toBe(0);
  });

  it('keeps the record when the file delete fails, so the delete can run again (S-29)', async () => {
    const { service, files, a } = await setup();
    await service.save(a, { routineId: ROUTINE, version: 1, pdf: PDF, pageCount: 1 });
    files.delete = () => Promise.reject(new Error('bucket down'));
    await expect(service.removeRoutinePdfs(a, ROUTINE)).rejects.toThrow('bucket down');
    expect(await service.list(a)).toHaveLength(1);
  });

  it('deletes its file when the record cannot be written, and logs a failed delete by error class only', async () => {
    const { service, files, metadata, lines, a } = await setup();
    metadata.insert = () => Promise.reject(new Error('db down'));
    await expect(
      service.save(a, { routineId: ROUTINE, version: 1, pdf: PDF, pageCount: 1 }),
    ).rejects.toThrow('db down');
    expect(files.objects.size).toBe(0);
    expect(lines).toEqual([]);

    files.delete = () => Promise.reject(new RangeError('pdfs/secret-key'));
    await expect(
      service.save(a, { routineId: ROUTINE, version: 2, pdf: PDF, pageCount: 1 }),
    ).rejects.toThrow('db down');
    expect(lines).toEqual(['accounts: PDF file delete after a failed save failed (RangeError)']);
  });

  it('deletes the bucket objects of the given records, each version exactly (S-33)', async () => {
    const { service, files } = await setup();
    await service.deleteFiles([
      { id: 'd1', objectVersion: 'v7' },
      { id: 'd2', objectVersion: null },
    ]);
    expect(files.deletes).toEqual([
      { key: pdfObjectKey('d1'), versionId: 'v7' },
      { key: pdfObjectKey('d2'), versionId: null },
    ]);
  });

  it('puts the PDF in the private bucket and answers a signed URL', async () => {
    const { service, files, a } = await setup();
    const out = await service.save(a, { routineId: ROUTINE, version: 3, pdf: PDF, pageCount: 2 });
    expect(out.created).toBe(true);
    expect(out.pdf).toMatchObject({ routineId: ROUTINE, version: 3, pageCount: 2 });
    expect(out.pdf.byteSize).toBe(PDF.byteLength);
    expect(out.pdf.url).toMatch(new RegExp(`^/v1/pdf-files/${out.pdf.id}\\?e=\\d+&s=`));
    expect(out.pdf.expiresAt).toBe('2026-11-01T08:05:00.000Z');
    const object = files.objects.get(pdfObjectKey(out.pdf.id));
    expect(object?.contentType).toBe('application/pdf');
    expect(object?.bytes).toEqual(PDF);
    expect(pdfObjectKey(out.pdf.id)).toBe(`pdfs/${out.pdf.id}`);
  });

  it('reuses the stored PDF of the same version without a second object', async () => {
    const { service, files, a } = await setup();
    const first = await service.save(a, { routineId: ROUTINE, version: 1, pdf: PDF, pageCount: 1 });
    const again = await service.find(a, ROUTINE, 1);
    expect(again?.id).toBe(first.pdf.id);
    expect(await service.find(a, ROUTINE, 2)).toBeNull();
    const second = await service.save(a, {
      routineId: ROUTINE,
      version: 1,
      pdf: PDF,
      pageCount: 1,
    });
    expect(second.created).toBe(false);
    expect(second.pdf.id).toBe(first.pdf.id);
    expect(files.objects.size).toBe(1);
  });

  it('refuses another parent child before anything reaches the bucket', async () => {
    const { service, files, a, b } = await setup();
    await expect(
      service.save(
        { ...a, accountId: b.accountId },
        { routineId: ROUTINE, version: 1, pdf: PDF, pageCount: 1 },
      ),
    ).rejects.toBeInstanceOf(ChildNotFoundError);
    expect(files.objects.size).toBe(0);
  });

  it('refuses a PDF over the byte ceiling', async () => {
    const { service, files, a } = await setup();
    const big = new Uint8Array(PDF_MAX_BYTES + 1);
    await expect(
      service.save(a, { routineId: ROUTINE, version: 1, pdf: big, pageCount: 1 }),
    ).rejects.toThrow('pdf-too-large');
    expect(files.objects.size).toBe(0);
  });

  it('serves the bytes for a valid signature only', async () => {
    const { service, a } = await setup();
    const { pdf } = await service.save(a, {
      routineId: ROUTINE,
      version: 1,
      pdf: PDF,
      pageCount: 1,
    });
    const { e, s } = query(pdf.url);
    expect(await service.file(pdf.id, e, s)).toEqual({ bytes: PDF });
    expect(await service.file(pdf.id, e, 'bad')).toBe('invalid-signature');
    expect(await service.file('not-a-uuid', e, s)).toBe('invalid-signature');
  });

  it('lists the child PDFs and removes one with its bucket object', async () => {
    const { service, files, a, b } = await setup();
    const { pdf } = await service.save(a, {
      routineId: ROUTINE,
      version: 1,
      pdf: PDF,
      pageCount: 1,
    });
    expect((await service.list(a)).map((p) => p.id)).toEqual([pdf.id]);
    expect(await service.list(b)).toEqual([]);
    expect(await service.remove(b, pdf.id)).toBe(false);
    expect(await service.remove(a, pdf.id)).toBe(true);
    expect(files.objects.size).toBe(0);
    expect(files.deletes).toEqual([{ key: `pdfs/${pdf.id}`, versionId: 'v1' }]);
  });

  it('deletes the files of one child and of the account, and exports them', async () => {
    const { service, files, a } = await setup();
    const one = await service.save(a, { routineId: ROUTINE, version: 1, pdf: PDF, pageCount: 1 });
    expect(await service.exportFiles(a.accountId)).toEqual([{ pdfId: one.pdf.id, bytes: PDF }]);
    await service.deleteChildFiles(a);
    expect(files.objects.size).toBe(0);
    await service.save(a, { routineId: ROUTINE, version: 2, pdf: PDF, pageCount: 1 });
    await service.deleteAccountFiles(a.accountId);
    expect(files.objects.size).toBe(0);
  });
});
