// Client of the export route of the API routines module (S-25): the stored PDF of one routine
// version in the private bucket, answered as a signed, short-lived URL on the API's own origin,
// then the PDF bytes from that URL. Answers are checked here, at the boundary.
import { PREVIEW_REFUSALS, type PreviewRefusal } from './routines-api';

export interface StoredPdf {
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

export type ExportError =
  'login-required' | 'stale' | 'unavailable' | 'timeout' | 'too-large' | 'refused' | 'failed';

export type ExportResult =
  | { pdf: StoredPdf }
  | { error: Exclude<ExportError, 'refused'> }
  | { error: 'refused'; reason: PreviewRefusal };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PDF_FILES = '/v1/pdf-files/';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function storedPdf(body: unknown, version: number): StoredPdf | undefined {
  const pdf = isObject(body) ? body['pdf'] : undefined;
  if (!isObject(pdf)) return undefined;
  const { id, routineId, url, createdAt, expiresAt, pageCount, byteSize } = pdf;
  if (
    !isString(id) ||
    !UUID.test(id) ||
    !isString(routineId) ||
    pdf['version'] !== version ||
    !isCount(pageCount) ||
    !isCount(byteSize) ||
    !isString(createdAt) ||
    !isString(expiresAt) ||
    // Only the API's own file route: never another origin.
    !isString(url) ||
    !url.startsWith(`${PDF_FILES}${id}?`)
  ) {
    return undefined;
  }
  return { id, routineId, version, pageCount, byteSize, createdAt, url, expiresAt };
}

export async function exportPdf(
  childId: string,
  routineId: string,
  version: number,
  fetchImpl: typeof fetch = fetch,
): Promise<ExportResult> {
  try {
    const url = `/v1/children/${encodeURIComponent(childId)}/routines/${encodeURIComponent(routineId)}/exports`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ version }),
    });
    const body: unknown = await res.json().catch(() => undefined);
    if (res.ok) {
      const pdf = storedPdf(body, version);
      return pdf ? { pdf } : { error: 'failed' };
    }
    const code = isObject(body) ? body['error'] : undefined;
    const reason = isObject(body) ? body['reason'] : undefined;
    if (res.status === 401) return { error: 'login-required' };
    if (res.status === 409) return { error: 'stale' };
    if (res.status === 503) return { error: code === 'render-timeout' ? 'timeout' : 'unavailable' };
    if (res.status === 422 && reason === 'pdf-too-large') return { error: 'too-large' };
    if (res.status === 422 && (PREVIEW_REFUSALS as readonly unknown[]).includes(reason)) {
      return { error: 'refused', reason: reason as PreviewRefusal };
    }
    return { error: 'failed' };
  } catch {
    return { error: 'failed' };
  }
}

/** The PDF bytes from its signed URL; throws for any answer that is not a PDF. */
export async function downloadPdf(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Uint8Array> {
  const res = await fetchImpl(url, { headers: { accept: 'application/pdf' } });
  if (!res.ok || res.headers.get('content-type') !== 'application/pdf') {
    throw new Error('pdf-download-failed');
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const magic = String.fromCharCode(...bytes.subarray(0, 5));
  if (magic !== '%PDF-') throw new Error('pdf-download-failed');
  return bytes;
}
