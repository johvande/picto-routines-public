// PDFs kept on this device for offline viewing and printing (S-25, OFF-01). The web app puts
// each downloaded PDF in Cache Storage under `/saved-pdfs/<id>.pdf`, with a small index
// (`/saved-pdfs/index.json`: ID, routine title, version, page count, when it was saved). The
// service worker (public/sw.js) serves those URLs from the cache, so a saved PDF opens in the
// browser's PDF viewer and prints without a network. Nothing here is sent anywhere. At most
// SAVED_PDFS_MAX are kept. Logout (auth-api.ts) and account deletion (account-api.ts) clear the
// whole cache; see docs/privacy-requirements.md.

/** Also in public/sw.js: keep the two in step. */
export const SAVED_PDFS_CACHE = 'picto-saved-pdfs-v1';
/**
 * PDFs kept per device (S25-10, decided by Johan on 2 Nov 2026): a save past this drops the
 * oldest copies, bytes and index entry. The "Saved PDFs" screen says so.
 */
export const SAVED_PDFS_MAX = 50;
const INDEX_URL = '/saved-pdfs/index.json';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The part of `window.caches` used here, so tests can pass an in-memory one. */
export interface CacheStorageLike {
  open(name: string): Promise<{
    match(url: string): Promise<Response | undefined>;
    put(url: string, response: Response): Promise<void>;
    delete(url: string): Promise<boolean>;
  }>;
  delete(name: string): Promise<boolean>;
}

export interface SavedPdf {
  /** The stored PDF's ID on the server (a random UUID). */
  id: string;
  /** The routine title, shown in the list on this device only. */
  title: string;
  version: number;
  pageCount: number;
  /** ISO time it was saved on this device. */
  savedAt: string;
}

export const savedPdfUrl = (id: string): string => `/saved-pdfs/${encodeURIComponent(id)}.pdf`;

/** Cache Storage of this browser, or undefined where there is none (an insecure origin). */
export function deviceCaches(): CacheStorageLike | undefined {
  return typeof caches === 'undefined' ? undefined : (caches as unknown as CacheStorageLike);
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Validate at the boundary: the index is read back from storage. */
function isSavedPdf(v: unknown): v is SavedPdf {
  return (
    isObject(v) &&
    typeof v['id'] === 'string' &&
    UUID.test(v['id']) &&
    typeof v['title'] === 'string' &&
    typeof v['version'] === 'number' &&
    typeof v['pageCount'] === 'number' &&
    typeof v['savedAt'] === 'string'
  );
}

/** The saved PDFs, newest first; an unreadable index counts as none. */
export async function listSavedPdfs(storage: CacheStorageLike): Promise<SavedPdf[]> {
  const cache = await storage.open(SAVED_PDFS_CACHE);
  const res = await cache.match(INDEX_URL);
  if (!res) return [];
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return [];
  }
  if (!Array.isArray(body)) return [];
  return (body as unknown[])
    .filter(isSavedPdf)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt) || a.id.localeCompare(b.id));
}

async function writeIndex(storage: CacheStorageLike, entries: SavedPdf[]): Promise<void> {
  const cache = await storage.open(SAVED_PDFS_CACHE);
  await cache.put(
    INDEX_URL,
    new Response(JSON.stringify(entries), { headers: { 'content-type': 'application/json' } }),
  );
}

/** Keeps the PDF on this device; an entry with the same ID is replaced. */
export async function savePdf(
  storage: CacheStorageLike,
  entry: SavedPdf,
  bytes: Uint8Array,
): Promise<void> {
  if (!UUID.test(entry.id)) throw new Error('invalid-pdf-id');
  const cache = await storage.open(SAVED_PDFS_CACHE);
  await cache.put(
    savedPdfUrl(entry.id),
    new Response(new Blob([bytes as BlobPart], { type: 'application/pdf' }), {
      headers: { 'content-type': 'application/pdf', 'content-length': String(bytes.byteLength) },
    }),
  );
  const others = (await listSavedPdfs(storage)).filter((e) => e.id !== entry.id);
  // Newest first, like the list; past SAVED_PDFS_MAX the oldest copies go (S25-10).
  const all = [entry, ...others].sort(
    (a, b) => b.savedAt.localeCompare(a.savedAt) || a.id.localeCompare(b.id),
  );
  const kept = all.slice(0, SAVED_PDFS_MAX);
  await writeIndex(storage, kept);
  for (const old of all.slice(SAVED_PDFS_MAX)) await cache.delete(savedPdfUrl(old.id));
}

export async function removeSavedPdf(storage: CacheStorageLike, id: string): Promise<void> {
  const cache = await storage.open(SAVED_PDFS_CACHE);
  await cache.delete(savedPdfUrl(id));
  await writeIndex(
    storage,
    (await listSavedPdfs(storage)).filter((e) => e.id !== id),
  );
}

/** Drops every saved PDF from this device (logout). */
export async function clearSavedPdfs(storage: CacheStorageLike | undefined = deviceCaches()) {
  await storage?.delete(SAVED_PDFS_CACHE);
}

// Characters no file system takes in a name, and the controls.
// eslint-disable-next-line no-control-regex
const NOT_IN_FILE_NAMES = /[/\\:*?"<>|\u0000-\u001f\u007f]/g;

/** The download's file name: the routine title in any script, without path characters. */
export function pdfFileName(title: string): string {
  const name = title.normalize('NFC').replace(NOT_IN_FILE_NAMES, '-').trim();
  return `${name === '' ? 'routine' : name}.pdf`;
}
