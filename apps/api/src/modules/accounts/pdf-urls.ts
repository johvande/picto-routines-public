// Short-lived signed URLs for stored PDFs (S-25, BE-05): the photo URL scheme of S-26
// (photo-urls.ts) on the PDF file route, with a key of its own, so a photo URL never opens a
// PDF and the other way round. The private bucket stays private (open question S26-1).
import { createFileUrlSigner, type PhotoUrlSigner } from './photo-urls.js';

export const PDF_FILES_PATH = '/v1/pdf-files/:pdfId';

export type PdfUrlSigner = PhotoUrlSigner;

export function createPdfUrlSigner(
  secret: string,
  options: { now?: () => Date; ttlSeconds?: number } = {},
): PdfUrlSigner {
  return createFileUrlSigner(secret, {
    ...options,
    path: PDF_FILES_PATH,
    info: 'picto pdf file urls v1',
  });
}
