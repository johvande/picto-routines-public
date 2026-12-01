import { describe, expect, it } from 'vitest';
import { PDF_FILES_PATH, createPdfUrlSigner } from './pdf-urls.js';
import { createPhotoUrlSigner } from './photo-urls.js';

// Signed URLs for stored PDFs (S-25): the same scheme as the photo URLs (S-26), with a key of
// their own, so a photo URL can never fetch a PDF and the other way round.

const SECRET = 'test-secret-that-is-long-enough-for-hkdf';
const ID = '0b6a7c1e-1d2f-4a3b-8c4d-5e6f7a8b9c0d';
const now = () => new Date('2026-11-01T08:00:00Z');

const query = (url: string) => {
  const params = new URL(url, 'http://x').searchParams;
  return { e: params.get('e'), s: params.get('s') };
};

describe('PDF URL signer', () => {
  it('signs a URL on the PDF file route that it verifies', () => {
    const signer = createPdfUrlSigner(SECRET, { now });
    const { url, expiresAt } = signer.sign(ID);
    expect(url.startsWith(PDF_FILES_PATH.replace(':pdfId', ID) + '?e=')).toBe(true);
    expect(expiresAt.toISOString()).toBe('2026-11-01T08:05:00.000Z');
    const { e, s } = query(url);
    expect(signer.verify(ID, e, s)).toBe(true);
    expect(signer.verify('another-id', e, s)).toBe(false);
  });

  it('refuses a photo signature for the same ID, and the PDF one on the photo signer', () => {
    const pdfs = createPdfUrlSigner(SECRET, { now });
    const photos = createPhotoUrlSigner(SECRET, { now });
    const photo = query(photos.sign(ID).url);
    expect(pdfs.verify(ID, photo.e, photo.s)).toBe(false);
    const pdf = query(pdfs.sign(ID).url);
    expect(photos.verify(ID, pdf.e, pdf.s)).toBe(false);
  });

  it('refuses an expired URL', () => {
    const { url } = createPdfUrlSigner(SECRET, { now }).sign(ID);
    const later = createPdfUrlSigner(SECRET, { now: () => new Date('2026-11-01T08:06:00Z') });
    const { e, s } = query(url);
    expect(later.verify(ID, e, s)).toBe(false);
  });
});
