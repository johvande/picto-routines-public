// Test helper: layout checks shared by the card templates (ADR-0042: the footer never
// overlaps cards or cut lines; PDF-05: nothing prints in the safe margin).
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { expect } from 'vitest';
import type { PaperSize } from '../render/paper.js';
import { SAFE_MARGIN_MM } from '../render/paper.js';
import { FOOTER } from '../render/prepare.js';
import type { RenderResult } from '../render/renderer.js';
import { rasterisePdf } from './raster.js';

const EPS = 0.01;

export function expectCardsClearOfFooter(result: RenderResult, widthMm: number): void {
  expect(result.layout).toHaveLength(result.pageCount);
  for (const page of result.layout) {
    const where = `page ${page.page}`;
    expect(page.cards.length, where).toBeGreaterThan(0);
    const lowest = Math.max(...page.cards.map((c) => c.bottom), page.lowestCutLine ?? 0);
    expect(page.footerTop, where).toBeGreaterThan(lowest);
    expect(page.footerBottom, where).toBeGreaterThan(page.footerTop);
    expect(page.footerBottom, where).toBeLessThanOrEqual(page.pageHeight - FOOTER.marginMm + EPS);
    for (const card of page.cards) {
      expect(card.top, where).toBeGreaterThanOrEqual(FOOTER.marginMm - EPS);
      expect(card.left, where).toBeGreaterThanOrEqual(FOOTER.marginMm - EPS);
      expect(card.right, where).toBeLessThanOrEqual(widthMm - FOOTER.marginMm + EPS);
      expect(card.bottom, where).toBeGreaterThan(card.top);
    }
  }
}

/**
 * Every layout probe (rows, cards, footer band, lowest cut line) lies inside the safe
 * margin of PDF-05, on every page. Probes without an x position are checked for y only.
 */
export function expectInsideSafeMargin(result: RenderResult, paper: PaperSize): void {
  const m = SAFE_MARGIN_MM;
  const inside = (where: string, y: number, x?: number) => {
    expect(y, where).toBeGreaterThanOrEqual(m - EPS);
    expect(y, where).toBeLessThanOrEqual(paper.heightMm - m + EPS);
    if (x === undefined) return;
    expect(x, where).toBeGreaterThanOrEqual(m - EPS);
    expect(x, where).toBeLessThanOrEqual(paper.widthMm - m + EPS);
  };
  expect(result.layout).toHaveLength(result.pageCount);
  for (const page of result.layout) {
    const at = `page ${page.page}`;
    inside(`${at} footer top`, page.footerTop);
    inside(`${at} footer bottom`, page.footerBottom);
    for (const row of page.rows) {
      inside(`${at} row top`, row.top);
      inside(`${at} row bottom`, row.bottom);
    }
    for (const card of page.cards) {
      inside(`${at} card start`, card.top, card.left);
      inside(`${at} card end`, card.bottom, card.right);
    }
    if (page.lowestCutLine !== null) inside(`${at} cut line`, page.lowestCutLine);
  }
}

/** Raster check resolution: 1 px is about 0.35 mm. */
const MARGIN_DPI = 72;

/**
 * Nothing but the white page background in the safe margin: rasterises the real PDF and
 * checks every pixel that lies wholly within the margin band (anti-aliasing of an edge on
 * the 10 mm line may tint the last pixel, so that one is left out).
 */
export async function expectBlankMargin(pdf: Uint8Array, paper: PaperSize): Promise<void> {
  const pages = await rasterisePdf(pdf, MARGIN_DPI);
  const pxPerMm = MARGIN_DPI / 25.4;
  const band = Math.floor(SAFE_MARGIN_MM * pxPerMm);
  for (const [n, png] of pages.entries()) {
    const image = await loadImage(png);
    expect(image.width, `page ${n + 1} width`).toBe(Math.round(paper.widthMm * pxPerMm));
    expect(image.height, `page ${n + 1} height`).toBe(Math.round(paper.heightMm * pxPerMm));
    const canvas = createCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
    let inked = 0;
    const box = { x0: Infinity, y0: Infinity, x1: -1, y1: -1 };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const inBand = x < band || y < band || x >= width - band || y >= height - band;
        if (!inBand) continue;
        const i = (y * width + x) * 4;
        if ((data[i] ?? 0) < 250 || (data[i + 1] ?? 0) < 250 || (data[i + 2] ?? 0) < 250) {
          inked += 1;
          box.x0 = Math.min(box.x0, x);
          box.y0 = Math.min(box.y0, y);
          box.x1 = Math.max(box.x1, x);
          box.y1 = Math.max(box.y1, y);
        }
      }
    }
    const mm = (px: number) => (px / pxPerMm).toFixed(2);
    expect(
      inked,
      `page ${n + 1}: inked pixels in the safe margin, x ${mm(box.x0)}..${mm(box.x1)} y ${mm(box.y0)}..${mm(box.y1)} mm (band ${band}px)`,
    ).toBe(0);
  }
}
