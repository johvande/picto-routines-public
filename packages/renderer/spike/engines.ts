// S-14 renderer spike: the two engines behind one small interface.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NodeCompiler } from '@myriaddreamin/typst-ts-node-compiler';
import { chromium, type Browser } from 'playwright-core';
import { FONT_FAMILY, FONT_FILES, SPIKE_DIR, fixtureImages, type RenderModel } from './model.js';

export type EngineName = 'typst' | 'chromium';

export interface SpikeEngine {
  name: EngineName;
  /** Engine version as reported by the engine itself. */
  version: string;
  render(model: RenderModel): Promise<Buffer>;
  close(): Promise<void>;
}

const TYPST_DIR = join(SPIKE_DIR, 'typst');
const TYPST_MAIN = join(TYPST_DIR, 'vertical-strip.typ');

/** UTC date parts for Typst `datetime`, which carries no time zone. */
function dateParts(iso: string) {
  const date = new Date(iso);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
  };
}

function typstVersion(compiler: NodeCompiler): string {
  const probe = compiler.compile({
    mainFileContent: '#metadata(str(sys.version)) <v>',
  }).result;
  if (!probe) return 'unknown';
  const found: unknown = compiler.query(probe, { selector: '<v>', field: 'value' });
  return Array.isArray(found) && typeof found[0] === 'string' ? found[0] : 'unknown';
}

/**
 * Typst through the typst.ts NAPI compiler (prebuilt binary, no install script).
 * Fonts are passed as blobs so only the spike font is offered by us.
 */
export async function createTypstEngine(): Promise<SpikeEngine> {
  const fontBlobs = await Promise.all([readFile(FONT_FILES.regular), readFile(FONT_FILES.bold)]);
  const compiler = NodeCompiler.create({ workspace: TYPST_DIR, fontArgs: [{ fontBlobs }] });
  return {
    name: 'typst',
    version: typstVersion(compiler),
    async render(model) {
      for (const [name, bytes] of fixtureImages(model)) {
        compiler.mapShadow(join(TYPST_DIR, 'assets', name), bytes);
      }
      const compiled = compiler.compile({
        mainFilePath: TYPST_MAIN,
        inputs: {
          model: JSON.stringify(model),
          date: JSON.stringify(dateParts(model.timestamp)),
        },
      });
      const document = compiled.result;
      if (!document || compiled.hasError()) {
        compiled.printDiagnostics();
        throw new Error('Typst compile failed');
      }
      return compiler.pdf(document, {
        creationTimestamp: Math.floor(Date.parse(model.timestamp) / 1000),
      });
    },
    async close() {
      compiler.evictCache(0);
    },
  };
}

/** Default Chrome location on macOS. Override with SPIKE_CHROME_PATH. */
export const DEFAULT_CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export function chromePath(): string {
  return process.env.SPIKE_CHROME_PATH ?? DEFAULT_CHROME_PATH;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** Quoted CSS string; the footer goes into a page margin box, which takes no HTML. */
function cssString(text: string): string {
  return `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\A ')}"`;
}

export interface HtmlFonts {
  regular: Buffer;
  bold: Buffer;
}

export async function loadHtmlFonts(): Promise<HtmlFonts> {
  const [regular, bold] = await Promise.all([
    readFile(FONT_FILES.regular),
    readFile(FONT_FILES.bold),
  ]);
  return { regular, bold };
}

/**
 * Same layout as typst/vertical-strip.typ, in HTML and print CSS. Fonts and images are
 * inlined as data URLs: a page set from a string may not load file:// resources.
 */
export function toHtml(model: RenderModel, fonts: HtmlFonts): string {
  const images = fixtureImages(model);
  const fontFace = (bytes: Buffer, weight: number) =>
    `@font-face { font-family: 'Spike ${FONT_FAMILY}'; font-weight: ${weight}; src: url('data:font/ttf;base64,${bytes.toString('base64')}') format('truetype'); }`;
  const rows = model.steps
    .map((step, index) => {
      const png = images.get(step.image)?.toString('base64') ?? '';
      const time = model.options.showTimes && step.time ? escapeHtml(step.time) : '';
      const done = model.options.doneBox ? '<div class="done"></div>' : '';
      const cut = index > 0 && model.options.cutLines ? '<div class="cut"></div>' : '';
      const gap = index > 0 && !model.options.cutLines ? '<div class="gap"></div>' : '';
      return `${cut}${gap}<div class="row"><div class="time">${time}</div><div class="card"><img src="data:image/png;base64,${png}" alt=""><div class="label">${escapeHtml(step.label)}</div></div><div class="done-cell">${done}</div></div>`;
    })
    .join('');
  const m = model.marginMm;
  return `<!doctype html>
<html lang="${escapeHtml(model.locale)}"><head><meta charset="utf-8"><title>${escapeHtml(model.title)}</title>
<style>
${fontFace(fonts.regular, 400)}
${fontFace(fonts.bold, 700)}
@page {
  size: ${model.paper.widthMm}mm ${model.paper.heightMm}mm;
  margin: ${m}mm ${m}mm ${m + 6}mm ${m}mm;
  @bottom-center { content: ${cssString(model.footer)}; font-family: 'Spike ${FONT_FAMILY}'; font-size: 7pt; vertical-align: top; padding-block-start: 2mm; }
}
html, body { margin: 0; padding: 0; }
body { font-family: 'Spike ${FONT_FAMILY}'; font-size: 14pt; color: #000; line-height: 1.2; }
h1 { font-size: 22pt; font-weight: 700; margin: 0 0 4mm 0; }
.row { display: grid; grid-template-columns: 16mm 1fr 16mm; column-gap: 3mm; align-items: center; break-inside: avoid; }
.time { text-align: end; }
.card { box-sizing: border-box; height: 34mm; border: 1pt solid #333; border-radius: 2mm; padding: 2mm; display: grid; grid-template-columns: 30mm 1fr; column-gap: 5mm; align-items: center; }
.card img { width: 30mm; height: 30mm; display: block; }
.label { font-size: 20pt; }
.done-cell { display: flex; justify-content: center; }
.done { box-sizing: border-box; width: 12mm; height: 12mm; border: 1pt solid #333; border-radius: 1mm; }
.cut { border-block-start: 0.5pt dashed #888; margin-block: 1.5mm; }
.gap { height: 3mm; }
</style></head>
<body><h1>${escapeHtml(model.title)}</h1>${rows}</body></html>`;
}

/**
 * HTML and CSS printed by headless Chrome. Uses the Chrome already installed on the
 * machine (no browser download); local only, skipped in CI.
 */
export async function createChromiumEngine(executablePath = chromePath()): Promise<SpikeEngine> {
  const fonts = await loadHtmlFonts();
  const browser: Browser = await chromium.launch({ executablePath, headless: true });
  return {
    name: 'chromium',
    version: browser.version(),
    async render(model) {
      const page = await browser.newPage();
      try {
        await page.setContent(toHtml(model, fonts), { waitUntil: 'load' });
        // A string, because this package compiles without the DOM lib.
        await page.evaluate('document.fonts.ready.then(() => true)');
        return await page.pdf({ preferCSSPageSize: true, printBackground: true });
      } finally {
        await page.close();
      }
    },
    async close() {
      await browser.close();
    },
  };
}
