// Public interface of the renderer (PDF-01 to PDF-04). S-15 adds the font manifest;
// S-16 adds the Typst renderer and the vertical-strip template; S-17 adds horizontal-row,
// cut-out-cards and now-next; S-18 adds paper limits, black-and-white mode and render
// warnings; S-24 adds the editor preview (rasterised pages of the real PDF); S-25 adds the PDF
// export (byte ceiling and time limit).
export {
  DEFAULT_FONT_ID,
  FALLBACK_FONT_ID,
  FONT_CANDIDATES,
  FONT_STACK,
  FONTS_DIR,
  fontCandidate,
  type FontCandidate,
  type FontFace,
  type FontId,
} from './fonts/manifest.js';
export type { PhotoAsset, RenderAssets } from './render/assets.js';
export {
  BwNotAllowedError,
  CardsPerPageError,
  MissingGlyphsError,
  RenderError,
  UnresolvedStepsError,
  type RenderErrorCode,
} from './render/errors.js';
export { CUT_OUT, NOW_NEXT, ROW, STRIP, TEMPLATES, type TemplateId } from './render/model.js';
export { PAPER_LIMITS, SAFE_MARGIN_MM, paperSizeMm, type PaperSize } from './render/paper.js';
export type { RenderWarning, RenderWarningCode } from './render/warnings.js';
export {
  createRenderer,
  type CardBox,
  type PageLayout,
  type RenderResult,
  type Renderer,
  type RendererDeps,
} from './render/renderer.js';
export {
  PREVIEW_DPI,
  PREVIEW_MAX_BYTES,
  PREVIEW_MAX_PAGES,
  PREVIEW_MAX_PAGE_PIXELS,
  PREVIEW_MAX_PDF_BYTES,
  PREVIEW_TIMEOUT_MS,
  PreviewInputError,
  PreviewTooLargeError,
  createRoutinePreview,
  type PageRasteriser,
  type RoutinePreview,
} from './preview/preview.js';
export { createPdfjsRasteriser } from './preview/rasterise.js';
export {
  EXPORT_MAX_BYTES,
  EXPORT_TIMEOUT_MS,
  PdfTooLargeError,
  RenderTimeoutError,
  createRoutineExport,
  type RoutineExport,
} from './export/export.js';
export {
  PINNED_TYPST_VERSION,
  TypstCompileError,
  TypstVersionMismatchError,
  createTypstEngine,
  type TypstEngine,
} from './typst/engine.js';
