// Test helper: what ended up in a PDF (fonts, text, page sizes). Copied from the S-14
// spike (spike/inspect.ts), which stays as it is.
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface PdfInspection {
  pages: number;
  /** Size of each page in millimetres, rounded to 0.1 mm. */
  pageSizesMm: [number, number][];
  /** Text per page, whitespace collapsed. */
  pageTexts: string[];
  /** Base font names used by text operators, subset prefix removed, sorted. */
  fonts: string[];
  /** Info dictionary entries pdfjs reports. */
  info: Record<string, unknown>;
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
  const pageTexts: string[] = [];
  const pageSizesMm: [number, number][] = [];
  const toMm = (pt: number) => Math.round((pt / 72) * 254) / 10;
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = page.view;
      pageSizesMm.push([toMm(x1 - x0), toMm(y1 - y0)]);
      const content = await page.getTextContent();
      const texts: string[] = [];
      for (const item of content.items) if ('str' in item) texts.push(item.str);
      pageTexts.push(texts.join(' ').replace(/\s+/gu, ' ').trim());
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
    const meta = await pdf.getMetadata();
    const info = (meta.info ?? {}) as Record<string, unknown>;
    return { pages: pdf.numPages, pageSizesMm, pageTexts, fonts: [...fonts].sort(), info };
  } finally {
    await task.destroy();
  }
}
