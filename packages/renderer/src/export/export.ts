// PDF export (S-25, PDF-01, PDF-05): the stored routine rendered to the real PDF the parent
// downloads and prints. Implements the API routines module's `RoutineExportPort` by shape (the
// compiled API cannot import this package, S05-11). Rendering on request has two guards (open
// question S24-2): a byte ceiling, so no PDF over the private bucket's limit is stored, and a
// time limit on the asynchronous part of the render (reading symbol and photo assets). The
// Typst compile itself is synchronous native code: it blocks the API process while it runs
// and the timer cannot interrupt it (open question S25-1: a worker thread or the job queue).
import type { Renderer } from '../render/renderer.js';
import { storedRoutine } from '../preview/preview.js';
import { RenderTimeoutError, withTimeLimit } from './time-limit.js';

/** Same as PDF_MAX_BYTES in the API accounts module and the routine_pdfs check. */
export const EXPORT_MAX_BYTES = 20 * 1024 * 1024;
/** A 40-page cut-out routine renders in a few seconds on a laptop. */
export const EXPORT_TIMEOUT_MS = 30_000;

export class PdfTooLargeError extends Error {
  override name = 'PdfTooLargeError';
  readonly code = 'pdf-too-large';
  constructor() {
    super('pdf-too-large');
  }
}

export { RenderTimeoutError };

export interface RoutineExport {
  /**
   * Throws PreviewInputError for a document that is not a valid routine, RenderError when it
   * cannot print, PdfTooLargeError over the ceiling and RenderTimeoutError after the limit.
   */
  render(document: Record<string, unknown>): Promise<{ pdf: Uint8Array; pageCount: number }>;
}

export function createRoutineExport(deps: {
  renderer: Renderer;
  maxBytes?: number;
  timeoutMs?: number;
}): RoutineExport {
  const maxBytes = deps.maxBytes ?? EXPORT_MAX_BYTES;
  const timeoutMs = deps.timeoutMs ?? EXPORT_TIMEOUT_MS;
  return {
    async render(document) {
      const routine = storedRoutine(document);
      const result = await withTimeLimit(deps.renderer.render(routine), timeoutMs);
      if (result.pdf.byteLength > maxBytes) throw new PdfTooLargeError();
      return { pdf: new Uint8Array(result.pdf), pageCount: result.pageCount };
    },
  };
}
