// Glyph check and text widths for the text a PDF will print. Templates turn font fallback
// off, so a character no embedded font covers would print as an empty box (S15-2): refuse
// instead. Widths let the model size the footer band before Typst runs.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as fontkit from 'fontkit';
import { DEFAULT_FONT_ID, FALLBACK_FONT_ID, FONTS_DIR, fontCandidate } from '../fonts/manifest.js';

let fontsByWeight: Map<number, fontkit.Font[]> | undefined;

/** Faces of the font stack by weight, in stack order. */
function stack(): Map<number, fontkit.Font[]> {
  if (fontsByWeight) return fontsByWeight;
  const byWeight = new Map<number, fontkit.Font[]>();
  for (const id of new Set([DEFAULT_FONT_ID, FALLBACK_FONT_ID])) {
    for (const face of fontCandidate(id).faces) {
      const font = fontkit.create(readFileSync(join(FONTS_DIR, face.file)));
      if (!('hasGlyphForCodePoint' in font)) throw new Error(`${face.file} is a collection`);
      byWeight.set(face.weight, [...(byWeight.get(face.weight) ?? []), font]);
    }
  }
  fontsByWeight = byWeight;
  return byWeight;
}

const hex = (point: number) => `U+${point.toString(16).toUpperCase().padStart(4, '0')}`;

/**
 * Code points of `texts` (plain spaces ignored) that the font stack cannot print in Regular
 * or in Bold, as `U+XXXX`, sorted. Both weights must cover a character: titles print bold.
 * Typst walks the font list, so one family per weight is enough.
 */
export function missingCodePoints(texts: readonly string[]): string[] {
  const weights = [...stack().values()];
  const missing = new Set<number>();
  for (const text of texts) {
    for (const char of text) {
      const point = char.codePointAt(0);
      // Only the plain space and line breaks need no glyph; U+202F and friends do.
      if (point === undefined || point === 0x20 || point === 0x0a || point === 0x0d) continue;
      if (!weights.every((fonts) => fonts.some((f) => f.hasGlyphForCodePoint(point)))) {
        missing.add(point);
      }
    }
  }
  return [...missing].sort((a, b) => a - b).map(hex);
}

const PT_TO_MM = 25.4 / 72;

/** Advance width of `text` in the first Regular face of the stack, in millimetres. */
export function textWidthMm(text: string, sizePt: number): number {
  const font = stack().get(400)?.[0];
  if (!font) throw new Error('font stack has no Regular face');
  return (font.layout(text).advanceWidth / font.unitsPerEm) * sizePt * PT_TO_MM;
}

/** Lines `text` needs when wrapped at spaces into `widthMm`. A word wider than that is one line. */
export function wrappedLines(text: string, sizePt: number, widthMm: number): number {
  const space = textWidthMm(' ', sizePt);
  let lines = 1;
  let used = 0;
  for (const word of text.split(' ')) {
    const w = textWidthMm(word, sizePt);
    if (used > 0 && used + space + w > widthMm) {
      lines += 1;
      used = w;
    } else {
      used += (used > 0 ? space : 0) + w;
    }
  }
  return lines;
}
