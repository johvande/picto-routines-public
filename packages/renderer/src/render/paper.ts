// Paper sizes in millimetres (PDF-05, template-spec section 3): A4, Letter and A5 in
// portrait or landscape, custom sizes from 50 to 1000 mm per side, and the 10 mm safe
// margin every template keeps clear for home printers.
import type { Paper } from '@picto/schema';
import { RenderError } from './errors.js';

/** Custom paper limits per side (template-spec section 3, routine.schema.json). */
export const PAPER_LIMITS = { minMm: 50, maxMm: 1000 } as const;

/** Nothing but the page background prints within this distance of an edge (PDF-05). */
export const SAFE_MARGIN_MM = 10;

const PRESETS = {
  A4: { widthMm: 210, heightMm: 297 },
  Letter: { widthMm: 215.9, heightMm: 279.4 },
  A5: { widthMm: 148, heightMm: 210 },
} as const;

export interface PaperSize {
  widthMm: number;
  heightMm: number;
}

export function paperSizeMm(paper: Paper): PaperSize {
  if (paper.size === 'custom') {
    const { widthMm, heightMm } = paper;
    // The schema has the same limits; a value past validation must not reach Typst. A
    // numeric string would pass the comparisons by coercion, so the type is checked too.
    for (const side of [widthMm, heightMm] as unknown[]) {
      if (typeof side !== 'number' || !(side >= PAPER_LIMITS.minMm && side <= PAPER_LIMITS.maxMm)) {
        throw new RenderError(
          'paper-size',
          `Custom paper sides must be ${PAPER_LIMITS.minMm} to ${PAPER_LIMITS.maxMm} mm`,
        );
      }
    }
    if (paper.orientation === undefined) return { widthMm, heightMm };
    const long = Math.max(widthMm, heightMm);
    const short = Math.min(widthMm, heightMm);
    return paper.orientation === 'landscape'
      ? { widthMm: long, heightMm: short }
      : { widthMm: short, heightMm: long };
  }
  const preset = PRESETS[paper.size];
  return paper.orientation === 'landscape'
    ? { widthMm: preset.heightMm, heightMm: preset.widthMm }
    : { ...preset };
}
