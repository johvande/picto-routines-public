// Client of the stored PDF list and delete routes (S-25, issue #68, PRV-05). GET and DELETE
// /v1/children/:childId/pdfs use ownChildGuard (login and own child; delete also our Origin).
// Answers are checked here, at the boundary. Titles are not on the PDF record (no labels in
// the database); the page joins them from the child's routine list. A URL is accepted only in
// the shape of the API's signed file route, so an answer cannot point a link at another site.
import { CHILDREN_URL } from '../children/children-api';
import { removeSavedPdf, type CacheStorageLike } from '../saved/saved-pdfs';

export interface StoredPdfItem {
  id: string;
  routineId: string;
  version: number;
  pageCount: number;
  byteSize: number;
  createdAt: string;
  /** Same-origin path on the API's signed PDF file route. */
  url: string;
  expiresAt: string;
}

export interface StoredPdfWithTitle extends StoredPdfItem {
  /** Latest title of the routine, or null when it cannot be read or the routine is gone. */
  title: string | null;
}

type Lookup<T> = T | 'login-required' | 'not-found' | 'failed';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PDF_FILES = '/v1/pdf-files/';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isVersion = (v: unknown): v is number => isCount(v) && v >= 1;

const pdfsUrl = (childId: string) => `${CHILDREN_URL}/${encodeURIComponent(childId)}/pdfs`;

function storedPdf(raw: unknown): StoredPdfItem | null {
  if (!isObject(raw)) return null;
  const { id, routineId, url, createdAt, expiresAt, version, pageCount, byteSize } = raw;
  if (
    !isString(id) ||
    !UUID.test(id) ||
    !isString(routineId) ||
    !isVersion(version) ||
    !isCount(pageCount) ||
    !isCount(byteSize) ||
    !isString(createdAt) ||
    !isString(expiresAt) ||
    !isString(url) ||
    !url.startsWith(`${PDF_FILES}${id}?`)
  ) {
    return null;
  }
  return { id, routineId, version, pageCount, byteSize, createdAt, url, expiresAt };
}

/** The child's stored PDFs, newest first, with fresh signed URLs. */
export async function fetchStoredPdfs(
  childId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Lookup<StoredPdfItem[]>> {
  try {
    const res = await fetchImpl(pdfsUrl(childId), { headers: { accept: 'application/json' } });
    if (res.status === 401) return 'login-required';
    if (res.status === 404) return 'not-found';
    if (!res.ok) return 'failed';
    const body: unknown = await res.json();
    if (!isObject(body) || !Array.isArray(body['pdfs'])) return 'failed';
    return (body['pdfs'] as unknown[]).map(storedPdf).filter((p): p is StoredPdfItem => p !== null);
  } catch {
    return 'failed';
  }
}

/** Deletes the bucket file then the record. Already gone counts as deleted. */
export async function deleteStoredPdf(
  childId: string,
  pdfId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<'deleted' | 'login-required' | 'failed'> {
  try {
    const res = await fetchImpl(`${pdfsUrl(childId)}/${encodeURIComponent(pdfId)}`, {
      method: 'DELETE',
      headers: { accept: 'application/json' },
    });
    if (res.status === 401) return 'login-required';
    return res.status === 204 || res.status === 404 ? 'deleted' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Names each PDF from the child's routine list. A missing routine stays untitled. */
export function withRoutineTitles(
  pdfs: readonly StoredPdfItem[],
  routines: readonly { id: string; title: string | null }[],
): StoredPdfWithTitle[] {
  const titles = new Map(routines.map((r) => [r.id, r.title]));
  return pdfs.map((pdf) => ({ ...pdf, title: titles.get(pdf.routineId) ?? null }));
}

/**
 * Deletes the stored PDF (file then record on the server), then the copy on this device
 * with the same ID if one exists. The device copy is left alone when the server delete fails.
 * Cache Storage can fail after a 204/404 (quota, private mode, open); that still counts as
 * deleted so the confirm dialog can close.
 */
export async function deleteStoredPdfEverywhere(
  childId: string,
  pdfId: string,
  fetchImpl: typeof fetch = fetch,
  storage?: CacheStorageLike,
): Promise<'deleted' | 'login-required' | 'failed'> {
  const result = await deleteStoredPdf(childId, pdfId, fetchImpl);
  if (result === 'deleted' && storage) {
    try {
      await removeSavedPdf(storage, pdfId);
    } catch {
      // Server already deleted. Device copy stays until logout or a later local remove.
    }
  }
  return result;
}

/** Whole kilobytes for the list; at least 1 so a small file is not shown as empty. */
export const kilobytesOf = (bytes: number): number => Math.max(1, Math.round(bytes / 1024));
