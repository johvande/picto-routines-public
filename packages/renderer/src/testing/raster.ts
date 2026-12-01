// Test helper: rasterises the real PDF (not the Typst SVG) with the preview rasteriser
// (pdfjs-dist onto a @napi-rs/canvas, S-24), and compares pages.
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { rasterisePages } from '../preview/rasterise.js';

/** template-spec.md section 6: CI compares rasterised pages at 150 dpi. */
export const GOLDEN_DPI = 150;

/**
 * Visual diff tolerance (QA-04), starting values set in S-16: a pixel differs when any
 * channel differs by more than PIXEL_DELTA; a page fails above MAX_DIFF_RATIO. Same
 * machine gives 0; the slack is for anti-aliasing differences between platforms.
 */
export const PIXEL_DELTA = 32;
export const MAX_DIFF_RATIO = 0.005;

/** One PNG per page. */
export function rasterisePdf(pdf: Uint8Array, dpi = GOLDEN_DPI): Promise<Buffer[]> {
  return rasterisePages(pdf, dpi);
}

export interface PageDiff {
  sameSize: boolean;
  width: number;
  height: number;
  differing: number;
  ratio: number;
}

async function pixels(png: Uint8Array) {
  const image = await loadImage(Buffer.from(png));
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height);
}

export async function diffPng(actual: Uint8Array, expected: Uint8Array): Promise<PageDiff> {
  const [a, e] = await Promise.all([pixels(actual), pixels(expected)]);
  if (a.width !== e.width || a.height !== e.height) {
    return { sameSize: false, width: a.width, height: a.height, differing: Infinity, ratio: 1 };
  }
  let differing = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    for (let c = 0; c < 4; c++) {
      if (Math.abs((a.data[i + c] ?? 0) - (e.data[i + c] ?? 0)) > PIXEL_DELTA) {
        differing += 1;
        break;
      }
    }
  }
  const total = a.width * a.height;
  return { sameSize: true, width: a.width, height: a.height, differing, ratio: differing / total };
}
