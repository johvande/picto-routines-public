import { describe, expect, it } from 'vitest';
import { downloadPdf, exportPdf } from './export-api';

// Client of the export route (S-25): the stored PDF of one routine version, then its bytes
// from the signed, same-origin file URL.

const CHILD = '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d';
const ROUTINE = '0b6a7c1e-1d2f-4a3b-8c4d-5e6f7a8b9c0d';
const PDF_ID = '00000000-0000-4000-8000-000000000001';
const stored = {
  id: PDF_ID,
  routineId: ROUTINE,
  version: 2,
  pageCount: 3,
  byteSize: 1234,
  createdAt: '2026-11-01T08:00:00.000Z',
  url: `/v1/pdf-files/${PDF_ID}?e=1999999999&s=abc`,
  expiresAt: '2026-11-01T08:05:00.000Z',
};

function fakeFetch(status: number, body?: unknown, contentType = 'application/json') {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const impl = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const payload =
      body instanceof Uint8Array ? body : body === undefined ? null : JSON.stringify(body);
    return Promise.resolve(
      new Response(payload as BodyInit | null, {
        status,
        headers: { 'content-type': contentType },
      }),
    );
  };
  return { impl: impl as typeof fetch, calls };
}

describe('exportPdf', () => {
  it('posts the version and reads the stored PDF', async () => {
    const { impl, calls } = fakeFetch(201, { pdf: stored });
    expect(await exportPdf(CHILD, ROUTINE, 2, impl)).toEqual({ pdf: stored });
    expect(calls[0]?.url).toBe(`/v1/children/${CHILD}/routines/${ROUTINE}/exports`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ version: 2 });
  });

  it.each([
    ['another version', { pdf: { ...stored, version: 3 } }],
    ['an outside URL', { pdf: { ...stored, url: 'https://evil.example/x.pdf' } }],
    ['a protocol-relative URL', { pdf: { ...stored, url: '//evil.example/x.pdf' } }],
    ['an ID that is not a UUID', { pdf: { ...stored, id: '../x' } }],
    ['no page count', { pdf: { ...stored, pageCount: 'x' } }],
  ])('answers failed for %s', async (_name, body) => {
    expect(await exportPdf(CHILD, ROUTINE, 2, fakeFetch(201, body).impl)).toEqual({
      error: 'failed',
    });
  });

  it.each([
    [401, {}, { error: 'login-required' }],
    [409, { error: 'version-conflict', version: 3 }, { error: 'stale' }],
    [503, { error: 'export-unavailable' }, { error: 'unavailable' }],
    [503, { error: 'render-timeout' }, { error: 'timeout' }],
    [
      422,
      { error: 'render-refused', reason: 'unresolved-steps' },
      { error: 'refused', reason: 'unresolved-steps' },
    ],
    [422, { error: 'render-refused', reason: 'pdf-too-large' }, { error: 'too-large' }],
    [422, { error: 'render-refused', reason: 'something-new' }, { error: 'failed' }],
    [500, { error: 'export-failed' }, { error: 'failed' }],
  ])('maps %i %j', async (status, body, expected) => {
    expect(await exportPdf(CHILD, ROUTINE, 2, fakeFetch(status, body).impl)).toEqual(expected);
  });

  it('answers failed when the network is down', async () => {
    const offline = (() => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch;
    expect(await exportPdf(CHILD, ROUTINE, 2, offline)).toEqual({ error: 'failed' });
  });
});

describe('downloadPdf', () => {
  const PDF = new TextEncoder().encode('%PDF-1.7\nfake');

  it('reads the PDF bytes from the signed URL', async () => {
    const { impl, calls } = fakeFetch(200, PDF, 'application/pdf');
    expect(await downloadPdf(stored.url, impl)).toEqual(PDF);
    expect(calls[0]?.url).toBe(stored.url);
  });

  it('refuses an answer that is not a PDF', async () => {
    await expect(downloadPdf(stored.url, fakeFetch(200, { a: 1 }).impl)).rejects.toThrow();
    await expect(
      downloadPdf(stored.url, fakeFetch(403, PDF, 'application/pdf').impl),
    ).rejects.toThrow();
    const html = new TextEncoder().encode('<html>');
    await expect(
      downloadPdf(stored.url, fakeFetch(200, html, 'application/pdf').impl),
    ).rejects.toThrow();
  });
});
