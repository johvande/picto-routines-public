// S-14 renderer spike: what ended up in a PDF (fonts, text, metadata) and whether
// the spike font covers a string.
import { createHash } from 'node:crypto';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface PdfInspection {
  pages: number;
  /** Size of the first page in millimetres, rounded to 0.1 mm. */
  pageSizeMm: [number, number];
  /** Text of all pages, whitespace collapsed. */
  text: string;
  /** Base font names used by text operators, subset prefix removed, sorted. */
  fonts: string[];
}

export async function inspectPdf(bytes: Uint8Array): Promise<PdfInspection> {
  const task = getDocument({
    data: new Uint8Array(bytes),
    fontExtraProperties: true,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  const pdf = await task.promise;
  const fonts = new Set<string>();
  const texts: string[] = [];
  const toMm = (pt: number) => Math.round((pt / 72) * 254) / 10;
  try {
    const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = (await pdf.getPage(1)).view;
    const pageSizeMm: [number, number] = [toMm(x1 - x0), toMm(y1 - y0)];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      for (const item of content.items) if ('str' in item) texts.push(item.str);
      const ops = await page.getOperatorList();
      ops.fnArray.forEach((fn, i) => {
        if (fn !== OPS.setFont) return;
        const id: unknown = ops.argsArray[i]?.[0];
        if (typeof id !== 'string' || !page.commonObjs.has(id)) return;
        const font: unknown = page.commonObjs.get(id);
        const name =
          font && typeof font === 'object' && 'name' in font && typeof font.name === 'string'
            ? font.name
            : 'unknown';
        fonts.add(name.replace(/^[A-Z]{6}\+/u, ''));
      });
    }
    return {
      pages: pdf.numPages,
      pageSizeMm,
      text: texts.join(' ').replace(/\s+/gu, ' ').trim(),
      fonts: [...fonts].sort(),
    };
  } finally {
    await task.destroy();
  }
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Blanks the PDF Info dates (`/CreationDate`, `/ModDate`, XMP dates) so two files can
 * be compared without the wall clock. Same-length replacement keeps xref offsets valid.
 */
export function maskDates(bytes: Uint8Array): Buffer {
  const text = Buffer.from(bytes).toString('latin1');
  const masked = text
    .replace(/\/(CreationDate|ModDate)\s*\((D:[^)]*)\)/gu, (all, _key: string, value: string) =>
      all.replace(value, '0'.repeat(value.length)),
    )
    .replace(
      /<(xmp:CreateDate|xmp:ModifyDate|xmp:MetadataDate)>([^<]*)</gu,
      (all, _tag: string, value: string) => all.replace(value, '0'.repeat(value.length)),
    );
  return Buffer.from(masked, 'latin1');
}

/** Code points a TrueType/OpenType font maps in its Unicode cmap (formats 4 and 12). */
export function cmapCodePoints(font: Buffer): Set<number> {
  const points = new Set<number>();
  const numTables = font.readUInt16BE(4);
  let cmap = -1;
  for (let i = 0; i < numTables; i++) {
    const record = 12 + i * 16;
    if (font.toString('latin1', record, record + 4) === 'cmap') {
      cmap = font.readUInt32BE(record + 8);
    }
  }
  if (cmap < 0) return points;
  const subtables = font.readUInt16BE(cmap + 2);
  for (let i = 0; i < subtables; i++) {
    const offset = cmap + font.readUInt32BE(cmap + 4 + i * 8 + 4);
    const format = font.readUInt16BE(offset);
    if (format === 4) {
      const segX2 = font.readUInt16BE(offset + 6);
      const ends = offset + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const rangeOffsets = deltas + segX2;
      for (let s = 0; s < segX2; s += 2) {
        const end = font.readUInt16BE(ends + s);
        const start = font.readUInt16BE(starts + s);
        const delta = font.readInt16BE(deltas + s);
        const rangeOffset = font.readUInt16BE(rangeOffsets + s);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          const glyph =
            rangeOffset === 0
              ? (c + delta) & 0xffff
              : font.readUInt16BE(rangeOffsets + s + rangeOffset + (c - start) * 2);
          if (glyph !== 0) points.add(c);
        }
      }
    } else if (format === 12) {
      const groups = font.readUInt32BE(offset + 12);
      for (let g = 0; g < groups; g++) {
        const group = offset + 16 + g * 12;
        const start = font.readUInt32BE(group);
        const end = font.readUInt32BE(group + 4);
        for (let c = start; c <= end; c++) points.add(c);
      }
    }
  }
  return points;
}

/** Characters of `text` (ignoring whitespace) the font has no glyph for. */
export function missingGlyphs(font: Buffer, text: string): string[] {
  const covered = cmapCodePoints(font);
  const missing = new Set<string>();
  for (const char of text.normalize('NFC')) {
    const point = char.codePointAt(0);
    if (point !== undefined && !/\s/u.test(char) && !covered.has(point)) missing.add(char);
  }
  return [...missing];
}
