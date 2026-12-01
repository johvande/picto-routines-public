// S-14 renderer spike runner: Typst against headless Chromium on the vertical-strip
// layout, A4. Usage: pnpm --filter @picto/renderer spike [--engines typst,chromium]
// Writes PDFs and report.{json,md} to spike/out/ (git-ignored). Local tool, not CI.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  chromePath,
  createChromiumEngine,
  createTypstEngine,
  type EngineName,
  type SpikeEngine,
} from './engines.js';
import { inspectPdf, maskDates, missingGlyphs, sha256, type PdfInspection } from './inspect.js';
import {
  FONT_FILES,
  SPIKE_DIR,
  SPIKE_EXAMPLES,
  loadRoutine,
  toRenderModel,
  type RenderModel,
  type SpikeExample,
} from './model.js';

const OUT_DIR = join(SPIKE_DIR, 'out');
const DETERMINISM_RUNS = 3;
const WARM_RUNS = 10;

interface GlyphResult {
  example: SpikeExample;
  bytes: number;
  pages: number;
  pageSizeMm: [number, number];
  fonts: string[];
  /** Characters of title and labels the spike font has no glyph for. */
  missingInFont: string[];
  /** Labels not found in the PDF text layer (pdfjs extraction). */
  labelsMissingFromText: string[];
}

interface EngineReport {
  engine: EngineName;
  version: string;
  determinism: {
    runs: number;
    rawHashes: string[];
    rawIdentical: boolean;
    /** Identical once PDF Info and XMP dates are blanked. */
    maskedIdentical: boolean;
  };
  timing: { coldMs: number; warmMedianMs: number; warmMaxMs: number; warmRuns: number };
  glyphs: GlyphResult[];
  footprint: { label: string; bytes: number | null }[];
}

const require = createRequire(import.meta.url);

async function dirSize(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (entry.isDirectory()) total += await dirSize(path);
    else if (entry.isFile()) total += (await stat(path)).size;
  }
  return total;
}

function packageDir(name: string, from = require): string | null {
  try {
    return dirname(from.resolve(`${name}/package.json`));
  } catch {
    return null;
  }
}

async function footprint(engine: EngineName): Promise<EngineReport['footprint']> {
  const sized = async (label: string, dir: string | null) => ({
    label,
    bytes: dir ? await dirSize(dir) : null,
  });
  if (engine === 'typst') {
    const wrapper = packageDir('@myriaddreamin/typst-ts-node-compiler');
    const native = `@myriaddreamin/typst-ts-node-compiler-${process.platform}-${process.arch}`;
    const nativeDir = wrapper ? packageDir(native, createRequire(join(wrapper, 'x.js'))) : null;
    return [
      await sized('@myriaddreamin/typst-ts-node-compiler (JS wrapper)', wrapper),
      await sized(`${native} (native binary)`, nativeDir),
    ];
  }
  return [
    await sized('playwright-core', packageDir('playwright-core')),
    // Not measured by the spike: the browser lives outside the repo.
    { label: `Chrome installation (${chromePath()})`, bytes: null },
  ];
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

async function create(name: EngineName): Promise<SpikeEngine> {
  return name === 'typst' ? createTypstEngine() : createChromiumEngine();
}

async function measure(name: EngineName, models: Map<SpikeExample, RenderModel>) {
  const main = models.get('nl-BE-ochtend.routine.json');
  if (!main) throw new Error('nl-BE example missing');
  await mkdir(join(OUT_DIR, name), { recursive: true });

  // Cold: engine start plus first render. Each determinism run uses a fresh engine.
  const outputs: Buffer[] = [];
  let coldMs = 0;
  let version = '';
  for (let run = 0; run < DETERMINISM_RUNS; run++) {
    const started = performance.now();
    const engine = await create(name);
    const pdf = await engine.render(main);
    const elapsed = performance.now() - started;
    if (run === 0) coldMs = elapsed;
    version = engine.version;
    outputs.push(pdf);
    await writeFile(join(OUT_DIR, name, `nl-BE-ochtend.run${run + 1}.pdf`), pdf);
    await engine.close();
  }
  const rawHashes = outputs.map(sha256);
  const maskedHashes = outputs.map((pdf) => sha256(maskDates(pdf)));

  const engine = await create(name);
  try {
    await engine.render(main); // warm-up
    const times: number[] = [];
    for (let run = 0; run < WARM_RUNS; run++) {
      const started = performance.now();
      await engine.render(main);
      times.push(performance.now() - started);
    }

    const font = await readFile(FONT_FILES.regular);
    const glyphs: GlyphResult[] = [];
    for (const [example, model] of models) {
      const pdf = await engine.render(model);
      await writeFile(join(OUT_DIR, name, example.replace('.routine.json', '.pdf')), pdf);
      const inspection: PdfInspection = await inspectPdf(pdf);
      const labels = model.steps.map((step) => step.label);
      glyphs.push({
        example,
        bytes: pdf.length,
        pages: inspection.pages,
        pageSizeMm: inspection.pageSizeMm,
        fonts: inspection.fonts,
        missingInFont: missingGlyphs(font, [model.title, ...labels].join(' ')),
        labelsMissingFromText: labels.filter((label) => !inspection.text.includes(label)),
      });
    }

    return {
      engine: name,
      version,
      determinism: {
        runs: DETERMINISM_RUNS,
        rawHashes,
        rawIdentical: new Set(rawHashes).size === 1,
        maskedIdentical: new Set(maskedHashes).size === 1,
      },
      timing: {
        coldMs: Math.round(coldMs),
        warmMedianMs: Math.round(median(times) * 10) / 10,
        warmMaxMs: Math.round(Math.max(...times) * 10) / 10,
        warmRuns: WARM_RUNS,
      },
      glyphs,
      footprint: await footprint(name),
    } satisfies EngineReport;
  } finally {
    await engine.close();
  }
}

const kb = (bytes: number | null) =>
  bytes === null ? 'not measured' : `${Math.round(bytes / 1024)} KiB`;

function toMarkdown(reports: EngineReport[], skipped: string[]): string {
  const lines = ['# S-14 renderer spike report', ''];
  lines.push(`Node ${process.version}, ${process.platform}-${process.arch}.`, '');
  lines.push(
    '| Engine | Version | 3 runs byte-identical | Identical with dates masked | Cold ms | Warm median ms | Warm max ms |',
  );
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of reports) {
    lines.push(
      `| ${r.engine} | ${r.version} | ${r.determinism.rawIdentical} | ${r.determinism.maskedIdentical} | ${r.timing.coldMs} | ${r.timing.warmMedianMs} | ${r.timing.warmMaxMs} |`,
    );
  }
  lines.push(
    '',
    '| Engine | Example | PDF size | Pages | Page mm | Fonts in PDF | Missing in font | Labels missing from text |',
  );
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const r of reports) {
    for (const g of r.glyphs) {
      lines.push(
        `| ${r.engine} | ${g.example} | ${kb(g.bytes)} | ${g.pages} | ${g.pageSizeMm.join(' x ')} | ${g.fonts.join(', ')} | ${g.missingInFont.join(' ') || 'none'} | ${g.labelsMissingFromText.length} |`,
      );
    }
  }
  lines.push('', '| Engine | Footprint item | Size |', '|---|---|---|');
  for (const r of reports)
    for (const f of r.footprint) lines.push(`| ${r.engine} | ${f.label} | ${kb(f.bytes)} |`);
  for (const s of skipped) lines.push('', `Skipped: ${s}`);
  return `${lines.join('\n')}\n`;
}

async function main() {
  const { values } = parseArgs({
    options: { engines: { type: 'string', default: 'typst,chromium' } },
  });
  const wanted = values.engines
    .split(',')
    .filter((e): e is EngineName => e === 'typst' || e === 'chromium');
  const models = new Map<SpikeExample, RenderModel>();
  for (const example of SPIKE_EXAMPLES)
    models.set(example, toRenderModel(await loadRoutine(example)));

  const reports: EngineReport[] = [];
  const skipped: string[] = [];
  for (const name of wanted) {
    if (name === 'chromium' && !existsSync(chromePath())) {
      skipped.push(`chromium (no browser at ${chromePath()}; set SPIKE_CHROME_PATH)`);
      continue;
    }
    reports.push(await measure(name, models));
  }
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(join(OUT_DIR, 'report.json'), `${JSON.stringify(reports, null, 2)}\n`);
  const markdown = toMarkdown(reports, skipped);
  await writeFile(join(OUT_DIR, 'report.md'), markdown);
  process.stdout.write(markdown);
}

await main();
