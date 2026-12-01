import { describe, expect, it } from 'vitest';
import {
  SAVED_PDFS_CACHE,
  SAVED_PDFS_MAX,
  clearSavedPdfs,
  listSavedPdfs,
  pdfFileName,
  removeSavedPdf,
  savePdf,
  savedPdfUrl,
  type CacheStorageLike,
  type SavedPdf,
} from './saved-pdfs';

// PDFs kept on this device for offline viewing and printing (S-25, OFF-01): the bytes and a
// small index in Cache Storage, which the service worker serves without a network.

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

const PDF = new TextEncoder().encode('%PDF-1.7\nfake\n%%EOF');
const entry = (over: Partial<SavedPdf> = {}): SavedPdf => ({
  id: '00000000-0000-4000-8000-000000000001',
  title: 'Ochtend',
  version: 2,
  pageCount: 1,
  savedAt: '2026-11-01T08:00:00.000Z',
  ...over,
});

describe('saved PDFs on this device', () => {
  it('keeps the bytes under a same-origin URL the service worker serves', async () => {
    const caches = memoryCaches();
    await savePdf(caches, entry(), PDF);
    const res = await (await caches.open(SAVED_PDFS_CACHE)).match(savedPdfUrl(entry().id));
    expect(res?.headers.get('content-type')).toBe('application/pdf');
    expect(new Uint8Array(await res!.arrayBuffer())).toEqual(PDF);
    expect(savedPdfUrl(entry().id)).toBe('/saved-pdfs/00000000-0000-4000-8000-000000000001.pdf');
  });

  // S25-10, decided by Johan on 2 Nov 2026: keep the newest 50 on the device.
  it('keeps only the newest 50: a save evicts the oldest index entries and their bytes', async () => {
    const caches = memoryCaches();
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const at = (n: number) => new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString();
    for (let n = 1; n <= SAVED_PDFS_MAX + 2; n += 1) {
      await savePdf(caches, entry({ id: id(n), savedAt: at(n) }), PDF);
    }
    expect(SAVED_PDFS_MAX).toBe(50);
    const kept = await listSavedPdfs(caches);
    expect(kept).toHaveLength(50);
    expect(kept[0]?.id).toBe(id(52));
    expect(kept.at(-1)?.id).toBe(id(3));
    const cache = await caches.open(SAVED_PDFS_CACHE);
    expect(await cache.match(savedPdfUrl(id(1)))).toBeUndefined();
    expect(await cache.match(savedPdfUrl(id(2)))).toBeUndefined();
    expect(await cache.match(savedPdfUrl(id(3)))).toBeDefined();
    expect(await cache.match(savedPdfUrl(id(52)))).toBeDefined();
  });

  it('lists newest first and replaces an entry with the same ID', async () => {
    const caches = memoryCaches();
    await savePdf(caches, entry(), PDF);
    const newer = entry({
      id: '00000000-0000-4000-8000-000000000002',
      savedAt: '2026-11-02T08:00:00.000Z',
    });
    await savePdf(caches, newer, PDF);
    await savePdf(caches, entry({ title: 'Ochtend school' }), PDF);
    expect((await listSavedPdfs(caches)).map((e) => [e.id.at(-1), e.title])).toEqual([
      ['2', 'Ochtend'],
      ['1', 'Ochtend school'],
    ]);
  });

  it('removes one PDF and clears them all', async () => {
    const caches = memoryCaches();
    await savePdf(caches, entry(), PDF);
    await savePdf(caches, entry({ id: '00000000-0000-4000-8000-000000000002' }), PDF);
    await removeSavedPdf(caches, entry().id);
    expect((await listSavedPdfs(caches)).map((e) => e.id.at(-1))).toEqual(['2']);
    expect(
      await (await caches.open(SAVED_PDFS_CACHE)).match(savedPdfUrl(entry().id)),
    ).toBeUndefined();
    await clearSavedPdfs(caches);
    expect(caches.stores.has(SAVED_PDFS_CACHE)).toBe(false);
    expect(await listSavedPdfs(caches)).toEqual([]);
  });

  it('ignores an index that is not what it wrote', async () => {
    const caches = memoryCaches();
    const cache = await caches.open(SAVED_PDFS_CACHE);
    await cache.put('/saved-pdfs/index.json', new Response('[{"id": 3}, "x"]'));
    expect(await listSavedPdfs(caches)).toEqual([]);
    await cache.put('/saved-pdfs/index.json', new Response('not json'));
    expect(await listSavedPdfs(caches)).toEqual([]);
  });

  it('refuses an ID that is not a UUID, so no other URL is written', async () => {
    const caches = memoryCaches();
    await expect(savePdf(caches, entry({ id: '../index.json' }), PDF)).rejects.toThrow();
  });

  it('names the download after the routine title, any script, without path characters', () => {
    expect(pdfFileName('Ochtend')).toBe('Ochtend.pdf');
    expect(pdfFileName('Πρωί / σχολείο')).toBe('Πρωί - σχολείο.pdf');
    expect(pdfFileName('a:b*c?"<>|\\')).toBe('a-b-c------.pdf');
    expect(pdfFileName('   ')).toBe('routine.pdf');
  });
});
