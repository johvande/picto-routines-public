// Editor preview (S-24, PDF-07): the routine is rendered to the real PDF and its pages are
// rasterised, so the preview is what prints. Implements the API routines module's
// `RoutinePreviewPort` by shape (the compiled API cannot import this package, S05-11).
import { MigrationError, migrateRoutine, type Routine, type ValidationResult } from '@picto/schema';
// Rendering on request has the export's guards (open question S24-2, Cursor review note on
// #63): a PDF byte ceiling and a time limit over render and rasterise, plus a pixel ceiling
// per page image and a byte ceiling on all page images of one answer.
import { PdfTooLargeError } from '../export/export.js';
import { withTimeLimit } from '../export/time-limit.js';
import type { Renderer } from '../render/renderer.js';
import type { RenderWarning } from '../render/warnings.js';
import { createPdfjsRasteriser } from './rasterise.js';

/** Screen resolution: an A4 page is 794 by 1123 px, sharp enough to read every label. */
export const PREVIEW_DPI = 96;
/** A long cut-out routine can have 40 pages; the preview shows the first ones. */
export const PREVIEW_MAX_PAGES = 12;
/** Same as EXPORT_MAX_BYTES: a PDF the export would refuse is not rasterised either. */
export const PREVIEW_MAX_PDF_BYTES = 20 * 1024 * 1024;
/** Same as EXPORT_TIMEOUT_MS, over render and rasterise together. */
export const PREVIEW_TIMEOUT_MS = 30_000;
/**
 * Pixels per page image: A4 at 96 dpi is 0.9 million. A larger custom paper (up to 1 m a side)
 * is drawn at a lower resolution so one page cannot need hundreds of MiB of canvas.
 */
export const PREVIEW_MAX_PAGE_PIXELS = 4_000_000;
/** All PNG pages of one preview answer (sent base64 in JSON). */
export const PREVIEW_MAX_BYTES = 32 * 1024 * 1024;

export interface PageRasteriser {
  /**
   * One PNG per page, the first `maxPages` pages. A page over `maxPagePixels` at `dpi` is drawn
   * at the resolution that fits.
   */
  rasterise(
    pdf: Uint8Array,
    options: { dpi: number; maxPages: number; maxPagePixels?: number },
  ): Promise<Uint8Array[]>;
}

/** The page images of one preview are over PREVIEW_MAX_BYTES. */
export class PreviewTooLargeError extends Error {
  override name = 'PreviewTooLargeError';
  readonly code = 'preview-too-large';
  constructor() {
    super('preview-too-large');
  }
}

export interface RoutinePreview {
  /** Throws PreviewInputError for a document that is not a valid routine, RenderError when it cannot print. */
  preview(document: Record<string, unknown>): Promise<{
    pageCount: number;
    pages: Uint8Array[];
    warnings: RenderWarning[];
  }>;
}

/**
 * A stored document of an unknown schemaVersion, or one that fails routine.schema.json after
 * the migrations (DB read of JSONB: validated here).
 */
export class PreviewInputError extends Error {
  override name = 'PreviewInputError';
  readonly code = 'invalid-routine';
  constructor() {
    // Paths and keywords would be enough, but they can name step IDs only; keep it fixed.
    super('Stored routine does not match routine.schema.json');
  }
}

/**
 * A stored version keeps the schemaVersion it was drafted with: migrate, then validate (DB
 * read of JSONB). PreviewInputError when it is not a routine. Shared with the export (S-25).
 */
export function storedRoutine(document: Record<string, unknown>): Routine {
  let checked: ValidationResult<Routine>;
  try {
    checked = migrateRoutine(document);
  } catch (error) {
    if (error instanceof MigrationError) throw new PreviewInputError();
    throw error;
  }
  if (!checked.ok) throw new PreviewInputError();
  return checked.value as Routine;
}

export function createRoutinePreview(deps: {
  renderer: Renderer;
  rasteriser?: PageRasteriser;
  dpi?: number;
  maxPages?: number;
  maxPdfBytes?: number;
  maxPagePixels?: number;
  maxBytes?: number;
  timeoutMs?: number;
}): RoutinePreview {
  const rasteriser = deps.rasteriser ?? createPdfjsRasteriser();
  const dpi = deps.dpi ?? PREVIEW_DPI;
  const maxPages = deps.maxPages ?? PREVIEW_MAX_PAGES;
  const maxPdfBytes = deps.maxPdfBytes ?? PREVIEW_MAX_PDF_BYTES;
  const maxPagePixels = deps.maxPagePixels ?? PREVIEW_MAX_PAGE_PIXELS;
  const maxBytes = deps.maxBytes ?? PREVIEW_MAX_BYTES;
  const timeoutMs = deps.timeoutMs ?? PREVIEW_TIMEOUT_MS;

  async function run(routine: Routine) {
    const result = await deps.renderer.render(routine);
    if (result.pdf.byteLength > maxPdfBytes) throw new PdfTooLargeError();
    const pages = await rasteriser.rasterise(result.pdf, { dpi, maxPages, maxPagePixels });
    const bytes = pages.reduce((sum, page) => sum + page.byteLength, 0);
    if (bytes > maxBytes) throw new PreviewTooLargeError();
    return { pageCount: result.pageCount, pages, warnings: result.warnings };
  }

  return {
    async preview(document) {
      return withTimeLimit(run(storedRoutine(document)), timeoutMs);
    },
  };
}
