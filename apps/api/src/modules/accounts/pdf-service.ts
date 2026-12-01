// Stored PDFs of routines (S-25, OFF-01, BE-05): save an exported PDF, list, delete, the
// signed file URL, and deletion and export with the child and the account. Records live in
// routine_pdfs (routine-pdfs.ts), bytes in the private bucket under `pdfs/<id>` through the
// same file store port as the photos (photo-files.ts). The routines module renders the PDF and
// hands the bytes here (RoutinePdfsPort). Log lines carry fixed text and error class names
// only, and errors carry fixed codes only: a PDF holds the routine's labels (ANL-01).
import { randomUUID } from 'node:crypto';
import { ChildNotFoundError, type ChildProfileStore } from './children.js';
import { errorName } from './log.js';
import type { PdfUrlSigner } from './pdf-urls.js';
import type { PhotoFileStore, StoredFile } from './photo-files.js';
import type { PdfKey, RoutinePdfRecord, RoutinePdfStore } from './routine-pdfs.js';

/** Bytes per stored PDF; a 40-page cut-out routine with photos stays far below it. */
export const PDF_MAX_BYTES = 20 * 1024 * 1024;

export const pdfObjectKey = (pdfId: string): string => `pdfs/${pdfId}`;

export interface PdfView {
  id: string;
  routineId: string;
  version: number;
  pageCount: number;
  byteSize: number;
  createdAt: string;
  /** Signed, short-lived (PHOTO_URL_TTL_SECONDS). */
  url: string;
  expiresAt: string;
}

/** A PDF over PDF_MAX_BYTES: it is not stored. */
export class PdfTooLargeError extends Error {
  override name = 'PdfTooLargeError';
  readonly code = 'pdf-too-large';
  constructor() {
    super('pdf-too-large');
  }
}

export interface NewPdf {
  routineId: string;
  version: number;
  pdf: Uint8Array;
  pageCount: number;
}

export interface RoutinePdfService {
  /**
   * Stores the PDF of one routine version, or answers the one already stored for it
   * (`created: false`, nothing put in the bucket). ChildNotFoundError for an unknown or
   * another parent's child, PdfTooLargeError over the ceiling; both before the bucket.
   */
  save(key: PdfKey, input: NewPdf): Promise<{ pdf: PdfView; created: boolean }>;
  /** The stored PDF of one routine version with a fresh URL, or null. */
  find(key: PdfKey, routineId: string, version: number): Promise<PdfView | null>;
  list(key: PdfKey): Promise<PdfView[]>;
  /** Deletes the bucket object, then the record. False for a PDF the child does not have. */
  remove(key: PdfKey, pdfId: string): Promise<boolean>;
  /** The signed file route: the bytes, when `e` and `s` are a valid signature for the PDF. */
  file(
    pdfId: string,
    e: unknown,
    s: unknown,
  ): Promise<{ bytes: Uint8Array } | 'invalid-signature' | 'not-found'>;
  /** Deletes the bucket objects of one child; run before the child is deleted. */
  deleteChildFiles(key: PdfKey): Promise<void>;
  /**
   * Deletes every stored PDF of one child, file then record. Run before a photo is deleted:
   * a stored PDF may print that photo, and the next export renders it again (PDF-01).
   */
  removeChildPdfs(key: PdfKey): Promise<void>;
  /**
   * Deletes every stored PDF of one routine of the child, file then record, and answers how
   * many (S-29). Run before the routine is deleted; a failed file delete keeps its record, so
   * the delete can run again.
   */
  removeRoutinePdfs(key: PdfKey, routineId: string): Promise<number>;
  /** Deletes every bucket object of the account; run before the account's data is deleted. */
  deleteAccountFiles(accountId: string): Promise<void>;
  /** Deletes the bucket objects of these records (account deletion, S-33). */
  deleteFiles(files: readonly StoredFile[]): Promise<void>;
  /** Every PDF file of the account for the export ZIP (S-33), oldest first. */
  exportFiles(accountId: string): Promise<PdfFileExport[]>;
  /** Like exportFiles, one file at a time, so the ZIP holds one PDF in memory (S-33). */
  exportFileStream(accountId: string): AsyncGenerator<PdfFileExport>;
}

export interface PdfFileExport {
  pdfId: string;
  bytes: Uint8Array;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createRoutinePdfService(deps: {
  children: Pick<ChildProfileStore, 'get'>;
  metadata: RoutinePdfStore;
  /** The private bucket (BE-05). */
  files: PhotoFileStore;
  signer: PdfUrlSigner;
  /** Fixed text and error class names only (ANL-01). */
  log: (line: string) => void;
}): RoutinePdfService {
  const { children, metadata, files, signer, log } = deps;
  const view = (record: RoutinePdfRecord): PdfView => {
    const { url, expiresAt } = signer.sign(record.id);
    return {
      id: record.id,
      routineId: record.routineId,
      version: record.routineVersion,
      pageCount: record.pageCount,
      byteSize: record.byteSize,
      createdAt: record.createdAt.toISOString(),
      url,
      expiresAt: expiresAt.toISOString(),
    };
  };
  const removeFile = (record: RoutinePdfRecord) =>
    files.delete(pdfObjectKey(record.id), record.objectVersion);
  const read = (record: RoutinePdfRecord) =>
    files.get(pdfObjectKey(record.id), record.objectVersion);
  // A file that is gone from the bucket is left out; its record stays in the account JSON.
  async function* exportFileStream(accountId: string): AsyncGenerator<PdfFileExport> {
    for (const record of await metadata.ofAccount(accountId)) {
      const bytes = await read(record);
      if (bytes) yield { pdfId: record.id, bytes };
    }
  }

  return {
    async save(key, input) {
      if (input.pdf.byteLength > PDF_MAX_BYTES) throw new PdfTooLargeError();
      // The child first, so a refused request never reaches the bucket; insert() checks again.
      if (!(await children.get(key.accountId, key.childId))) throw new ChildNotFoundError();
      const existing = await metadata.find(key, input.routineId, input.version);
      if (existing) return { pdf: view(existing), created: false };
      const id = randomUUID();
      const objectKey = pdfObjectKey(id);
      const { versionId } = await files.put(objectKey, input.pdf, 'application/pdf');
      try {
        const record = await metadata.insert(key, {
          id,
          routineId: input.routineId,
          routineVersion: input.version,
          pageCount: input.pageCount,
          byteSize: input.pdf.byteLength,
          objectVersion: versionId,
        });
        // A concurrent export of the same version stored first: keep that one only. A failed
        // delete of this copy does not fail the export: the stored PDF is valid.
        if (record.id !== id) await files.delete(objectKey, versionId).catch(() => undefined);
        return { pdf: view(record), created: record.id === id };
      } catch (error) {
        // No record, no file: an object nobody can reach must not stay in the bucket.
        await files.delete(objectKey, versionId).catch((deleteError: unknown) => {
          log(`accounts: PDF file delete after a failed save failed (${errorName(deleteError)})`);
        });
        throw error;
      }
    },
    async find(key, routineId, version) {
      const record = await metadata.find(key, routineId, version);
      return record ? view(record) : null;
    },
    list: async (key) => (await metadata.list(key)).map(view),
    async remove(key, pdfId) {
      const record = await metadata.get(key, pdfId);
      if (!record) return false;
      await removeFile(record);
      return metadata.remove(key, pdfId);
    },
    async file(pdfId, e, s) {
      if (!UUID.test(pdfId) || !signer.verify(pdfId, e, s)) return 'invalid-signature';
      const record = await metadata.byId(pdfId);
      const bytes = record ? await read(record) : null;
      if (!record || !bytes) return 'not-found';
      return { bytes };
    },
    async deleteChildFiles(key) {
      for (const record of await metadata.list(key)) await removeFile(record);
    },
    async removeChildPdfs(key) {
      for (const record of await metadata.list(key)) {
        await removeFile(record);
        await metadata.remove(key, record.id);
      }
    },
    async removeRoutinePdfs(key, routineId) {
      let removed = 0;
      for (const record of await metadata.list(key)) {
        if (record.routineId !== routineId) continue;
        await removeFile(record);
        if (await metadata.remove(key, record.id)) removed += 1;
      }
      return removed;
    },
    async deleteAccountFiles(accountId) {
      for (const record of await metadata.ofAccount(accountId)) await removeFile(record);
    },
    async deleteFiles(stored) {
      for (const file of stored) await files.delete(pdfObjectKey(file.id), file.objectVersion);
    },
    async exportFiles(accountId) {
      const out: PdfFileExport[] = [];
      for await (const file of exportFileStream(accountId)) out.push(file);
      return out;
    },
    exportFileStream,
  };
}
