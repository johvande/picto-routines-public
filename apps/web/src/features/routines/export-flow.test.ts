import { describe, expect, it } from 'vitest';
import type { CacheStorageLike, SavedPdf } from '../saved/saved-pdfs';
import { latestRun, runExport, startLatestExport } from './export-flow';

// The export button's flow (S-25): ask the API for the stored PDF of the version on screen,
// fetch its bytes, start the download and keep a copy on this device for offline reprints.

const CHILD = '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d';
const ROUTINE = '0b6a7c1e-1d2f-4a3b-8c4d-5e6f7a8b9c0d';
const PDF_ID = '00000000-0000-4000-8000-000000000001';
const PDF = new TextEncoder().encode('%PDF-1.7\nfake');
const stored = {
  id: PDF_ID,
  routineId: ROUTINE,
  version: 2,
  pageCount: 3,
  byteSize: PDF.byteLength,
  createdAt: '2026-11-01T08:00:00.000Z',
  url: `/v1/pdf-files/${PDF_ID}?e=1999999999&s=abc`,
  expiresAt: '2026-11-01T08:05:00.000Z',
};

function api(exportStatus = 201, exportBody: unknown = { pdf: stored }) {
  const urls: string[] = [];
  const impl = (url: string | URL | Request) => {
    urls.push(String(url));
    if (String(url).startsWith('/v1/pdf-files/')) {
      return Promise.resolve(
        new Response(PDF, { status: 200, headers: { 'content-type': 'application/pdf' } }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify(exportBody), {
        status: exportStatus,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { impl: impl as typeof fetch, urls };
}

function storage(fail = false) {
  const saved: { entry: SavedPdf; bytes: Uint8Array }[] = [];
  const index: SavedPdf[] = [];
  const caches: CacheStorageLike = {
    open: async () => ({
      match: async (url: string) =>
        url.endsWith('index.json') ? new Response(JSON.stringify(index)) : undefined,
      put: async (url: string, res: Response) => {
        if (fail) throw new Error('quota');
        if (url.endsWith('index.json')) {
          index.splice(0, index.length, ...((await res.json()) as SavedPdf[]));
        } else {
          saved.push({ entry: index[0]!, bytes: new Uint8Array(await res.arrayBuffer()) });
        }
      },
      delete: async () => true,
    }),
    delete: async () => true,
  };
  return { caches, saved, index };
}

const input = (over: Partial<Parameters<typeof runExport>[0]> = {}) => {
  const downloads: { name: string; bytes: Uint8Array }[] = [];
  return {
    downloads,
    input: {
      childId: CHILD,
      routineId: ROUTINE,
      version: 2,
      title: 'Ochtend',
      fetchImpl: api().impl,
      storage: storage().caches,
      download: (bytes: Uint8Array, name: string) => {
        downloads.push({ name, bytes });
      },
      now: () => new Date('2026-11-01T09:00:00Z'),
      ...over,
    },
  };
};

describe('latestRun', () => {
  it('counts only the run started last as current', () => {
    const runs = latestRun();
    const first = runs.start();
    expect(runs.isCurrent(first)).toBe(true);
    const second = runs.start();
    expect(runs.isCurrent(first)).toBe(false);
    expect(runs.isCurrent(second)).toBe(true);
  });
});

describe('startLatestExport', () => {
  it('drops the download and the answer of an older run that finishes after a newer one', async () => {
    const runs = latestRun();
    let releaseFirst: () => void = () => undefined;
    const slow = ((url: string) =>
      String(url).startsWith('/v1/pdf-files/')
        ? new Promise<Response>((resolve) => {
            releaseFirst = () => resolve(new Response(PDF, { status: 200 }));
          })
        : api().impl(url)) as typeof fetch;
    const answers: string[] = [];
    const firstDevice = storage();
    const first = input({ fetchImpl: slow, storage: firstDevice.caches });
    const firstDone = startLatestExport(
      runs,
      first.input,
      () => true,
      () => answers.push('first'),
    );
    await new Promise((r) => setTimeout(r, 0));
    const second = input();
    await startLatestExport(
      runs,
      second.input,
      () => true,
      () => answers.push('second'),
    );
    releaseFirst();
    await firstDone;
    expect(answers).toEqual(['second']);
    expect(first.downloads).toEqual([]);
    expect(firstDevice.index).toEqual([]);
    expect(second.downloads).toHaveLength(1);
  });

  it('drops the download and the answer when the version on screen changed meanwhile', async () => {
    const runs = latestRun();
    const answers: string[] = [];
    const device = storage();
    const { input: args, downloads } = input({ storage: device.caches });
    await startLatestExport(
      runs,
      args,
      () => false,
      () => answers.push('done'),
    );
    expect(downloads).toEqual([]);
    expect(device.index).toEqual([]);
    expect(answers).toEqual([]);
  });
});

describe('runExport', () => {
  it('downloads the stored PDF and keeps it on this device', async () => {
    const device = storage();
    const { input: args, downloads } = input({ storage: device.caches });
    expect(await runExport(args)).toEqual({ status: 'done', savedOnDevice: true });
    expect(downloads).toEqual([{ name: 'Ochtend.pdf', bytes: PDF }]);
    expect(device.index).toEqual([
      {
        id: PDF_ID,
        title: 'Ochtend',
        version: 2,
        pageCount: 3,
        savedAt: '2026-11-01T09:00:00.000Z',
      },
    ]);
  });

  it('still downloads when this device cannot keep a copy', async () => {
    const { input: args, downloads } = input({ storage: storage(true).caches });
    expect(await runExport(args)).toEqual({ status: 'done', savedOnDevice: false });
    expect(downloads).toHaveLength(1);
    const { input: none } = input({ storage: undefined });
    expect(await runExport(none)).toEqual({ status: 'done', savedOnDevice: false });
  });

  it('names the export refusal and downloads nothing', async () => {
    const { input: args, downloads } = input({
      fetchImpl: api(422, { error: 'render-refused', reason: 'unresolved-steps' }).impl,
    });
    expect(await runExport(args)).toEqual({
      status: 'error',
      error: 'refused',
      reason: 'unresolved-steps',
    });
    expect(downloads).toEqual([]);
  });

  it('answers failed when the PDF bytes cannot be fetched', async () => {
    const impl = ((url: string) =>
      String(url).startsWith('/v1/pdf-files/')
        ? Promise.resolve(new Response('nope', { status: 403 }))
        : api().impl(url)) as typeof fetch;
    const { input: args, downloads } = input({ fetchImpl: impl });
    expect(await runExport(args)).toEqual({ status: 'error', error: 'failed' });
    expect(downloads).toEqual([]);
  });
});
