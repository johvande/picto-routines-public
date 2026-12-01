import { describe, expect, it } from 'vitest';
import {
  SAVED_PDFS_CACHE,
  savePdf,
  type CacheStorageLike,
  type SavedPdf,
} from '../saved/saved-pdfs';
import {
  deleteStoredPdf,
  deleteStoredPdfEverywhere,
  fetchStoredPdfs,
  kilobytesOf,
  withRoutineTitles,
} from './stored-pdfs-api';

// Client of GET/DELETE /v1/children/:childId/pdfs (S-25 list route, issue #68): answers are
// checked here, at the boundary. Titles come from the child's routine list (the PDF record
// stores no labels). Only signed URLs on our own file route are kept.

const CHILD = '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d';
const ROUTINE = '0b6a7c1e-1d2f-4a3b-8c4d-5e6f7a8b9c0d';
const PDF_ID = '00000000-0000-4000-8000-000000000001';
const stored = {
  id: PDF_ID,
  routineId: ROUTINE,
  version: 2,
  pageCount: 3,
  byteSize: 2048,
  createdAt: '2026-11-01T08:00:00.000Z',
  url: `/v1/pdf-files/${PDF_ID}?e=1999999999&s=abc`,
  expiresAt: '2026-11-01T08:05:00.000Z',
};

function fakeFetch(status: number, body?: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const impl = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { impl: impl as typeof fetch, calls };
}

describe('fetchStoredPdfs', () => {
  it('reads the child PDFs from the ownChildGuard list route, keeping only signed file URLs', async () => {
    const evil = [
      { ...stored, id: 'b', url: 'javascript:alert(1)' },
      { ...stored, id: 'c', url: 'https://evil.example/v1/pdf-files/x?e=1&s=x' },
      { ...stored, id: 'd', url: '//evil.example/v1/pdf-files/x?e=1&s=x' },
    ];
    const { impl, calls } = fakeFetch(200, { pdfs: [stored, ...evil] });
    const out = await fetchStoredPdfs(CHILD, impl);
    expect(calls[0]?.url).toBe(`/v1/children/${CHILD}/pdfs`);
    expect(calls[0]?.init?.headers).toEqual({ accept: 'application/json' });
    expect(out).toEqual([stored]);
  });

  it('tells login, unknown child and failures apart, and refuses a malformed answer', async () => {
    expect(await fetchStoredPdfs(CHILD, fakeFetch(401).impl)).toBe('login-required');
    expect(await fetchStoredPdfs(CHILD, fakeFetch(404).impl)).toBe('not-found');
    expect(await fetchStoredPdfs(CHILD, fakeFetch(500).impl)).toBe('failed');
    expect(await fetchStoredPdfs(CHILD, fakeFetch(503, { error: 'pdfs-unavailable' }).impl)).toBe(
      'failed',
    );
    expect(await fetchStoredPdfs(CHILD, fakeFetch(200, { pdfs: 'x' }).impl)).toBe('failed');
    expect(
      await fetchStoredPdfs(CHILD, fakeFetch(200, { pdfs: [{ ...stored, id: '../x' }] }).impl),
    ).toEqual([]);
  });

  it('answers failed when the network is down', async () => {
    const offline = (() => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch;
    expect(await fetchStoredPdfs(CHILD, offline)).toBe('failed');
  });
});

describe('deleteStoredPdf', () => {
  it('deletes one PDF of this child', async () => {
    const { impl, calls } = fakeFetch(204);
    expect(await deleteStoredPdf(CHILD, PDF_ID, impl)).toBe('deleted');
    expect(calls[0]?.url).toBe(`/v1/children/${CHILD}/pdfs/${PDF_ID}`);
    expect(calls[0]?.init?.method).toBe('DELETE');
    expect(new Headers(calls[0]?.init?.headers).get('accept')).toBe('application/json');
  });

  it('treats an already-gone PDF as deleted, and tells login and failures apart', async () => {
    expect(await deleteStoredPdf(CHILD, PDF_ID, fakeFetch(404).impl)).toBe('deleted');
    expect(await deleteStoredPdf(CHILD, PDF_ID, fakeFetch(401).impl)).toBe('login-required');
    expect(
      await deleteStoredPdf(CHILD, PDF_ID, fakeFetch(403, { error: 'forbidden-origin' }).impl),
    ).toBe('failed');
    expect(await deleteStoredPdf(CHILD, PDF_ID, fakeFetch(500).impl)).toBe('failed');
  });

  it('encodes the child and PDF IDs in the path', async () => {
    const { impl, calls } = fakeFetch(204);
    await deleteStoredPdf('a&b', 'c d', impl);
    expect(calls[0]?.url).toBe('/v1/children/a%26b/pdfs/c%20d');
  });
});

describe('withRoutineTitles', () => {
  it('names each PDF from the matching routine, and untitled when the routine is gone', () => {
    expect(
      withRoutineTitles(
        [stored],
        [
          { id: ROUTINE, title: 'Ochtend' },
          { id: 'other', title: 'Avond' },
        ],
      ),
    ).toEqual([{ ...stored, title: 'Ochtend' }]);
    expect(withRoutineTitles([stored], [{ id: ROUTINE, title: null }])).toEqual([
      { ...stored, title: null },
    ]);
    expect(withRoutineTitles([stored], [])).toEqual([{ ...stored, title: null }]);
  });
});

describe('kilobytesOf', () => {
  it('rounds byte size to at least one kilobyte for the list', () => {
    expect(kilobytesOf(2048)).toBe(2);
    expect(kilobytesOf(1234)).toBe(1);
    expect(kilobytesOf(10)).toBe(1);
  });
});

function memoryCaches(): CacheStorageLike & { stores: Map<string, Map<string, Response>> } {
  const stores = new Map<string, Map<string, Response>>();
  const open = (name: string) => {
    let store = stores.get(name);
    if (!store) stores.set(name, (store = new Map()));
    const s = store;
    return Promise.resolve({
      match: (url: string) => Promise.resolve(s.get(url)?.clone()),
      put: (url: string, res: Response) => {
        s.set(url, res);
        return Promise.resolve();
      },
      delete: (url: string) => Promise.resolve(s.delete(url)),
    });
  };
  return {
    stores,
    open,
    delete: (name) => Promise.resolve(stores.delete(name)),
  };
}

const deviceEntry = (): SavedPdf => ({
  id: PDF_ID,
  title: 'Ochtend',
  version: 2,
  pageCount: 3,
  savedAt: '2026-11-01T08:00:00.000Z',
});

describe('deleteStoredPdfEverywhere', () => {
  it('deletes the server PDF first, then the copy on this device with the same ID', async () => {
    const caches = memoryCaches();
    await savePdf(caches, deviceEntry(), new TextEncoder().encode('%PDF-1.7\n'));
    const { impl, calls } = fakeFetch(204);
    expect(await deleteStoredPdfEverywhere(CHILD, PDF_ID, impl, caches)).toBe('deleted');
    expect(calls[0]?.init?.method).toBe('DELETE');
    const cache = await caches.open(SAVED_PDFS_CACHE);
    expect(await cache.match(`/saved-pdfs/${PDF_ID}.pdf`)).toBeUndefined();
  });

  it('leaves the device copy when the server delete fails', async () => {
    const caches = memoryCaches();
    await savePdf(caches, deviceEntry(), new TextEncoder().encode('%PDF-1.7\n'));
    expect(await deleteStoredPdfEverywhere(CHILD, PDF_ID, fakeFetch(500).impl, caches)).toBe(
      'failed',
    );
    expect(
      await (await caches.open(SAVED_PDFS_CACHE)).match(`/saved-pdfs/${PDF_ID}.pdf`),
    ).toBeDefined();
  });

  it('still deletes on the server when this browser has no copy', async () => {
    expect(await deleteStoredPdfEverywhere(CHILD, PDF_ID, fakeFetch(204).impl, undefined)).toBe(
      'deleted',
    );
  });

  it('still reports deleted when Cache Storage cannot be opened after a 204', async () => {
    const storage: CacheStorageLike = {
      open: () => Promise.reject(new DOMException('QuotaExceededError')),
      delete: () => Promise.reject(new DOMException('QuotaExceededError')),
    };
    expect(await deleteStoredPdfEverywhere(CHILD, PDF_ID, fakeFetch(204).impl, storage)).toBe(
      'deleted',
    );
  });
});
