// Rasterises the real PDF (not the Typst SVG) with pdfjs-dist onto a @napi-rs/canvas (prebuilt
// Skia binary, no install script). Used by the editor preview (S-24, PDF-07) and the golden
// tests (S-16), so the preview and the visual diff see the same pixels.
import { createCanvas } from '@napi-rs/canvas';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PageRasteriser } from './preview.js';

/**
 * One PNG per page, white background, the first `maxPages` pages. A page over `maxPagePixels`
 * at `dpi` is drawn at the largest scale that fits (S24-2).
 */
export async function rasterisePages(
  pdf: Uint8Array,
  dpi: number,
  maxPages = Number.POSITIVE_INFINITY,
  maxPagePixels = Number.POSITIVE_INFINITY,
): Promise<Buffer[]> {
  const task = getDocument({
    data: new Uint8Array(pdf),
    disableFontFace: true,
    // No isEvalSupported: pdfjs-dist 6 has no eval path left (rasterise.test.ts guards it, S24-2).
    useSystemFonts: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  try {
    const pages: Buffer[] = [];
    const last = Math.min(doc.numPages, maxPages);
    for (let n = 1; n <= last; n++) {
      const page = await doc.getPage(n);
      const full = page.getViewport({ scale: 1 });
      // Rounding up to whole pixels can add a row and a column, so keep 1 % headroom.
      const fit = Math.sqrt((maxPagePixels * 0.99) / (full.width * full.height));
      const viewport = page.getViewport({ scale: Math.min(dpi / 72, fit) });
      const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      // @napi-rs/canvas implements the 2D context pdfjs draws on; the DOM types differ.
      await page.render({ canvas: canvas as never, canvasContext: context as never, viewport })
        .promise;
      pages.push(await canvas.encode('png'));
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

export function createPdfjsRasteriser(): PageRasteriser {
  return {
    rasterise: (pdf, { dpi, maxPages, maxPagePixels }) =>
      rasterisePages(pdf, dpi, maxPages, maxPagePixels),
  };
}
