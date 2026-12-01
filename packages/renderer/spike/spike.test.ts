import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  chromePath,
  createChromiumEngine,
  createTypstEngine,
  toHtml,
  type SpikeEngine,
} from './engines.js';
import { inspectPdf, maskDates, missingGlyphs, sha256 } from './inspect.js';
import { FONT_FILES, fixturePng, loadRoutine, toRenderModel, type SpikeExample } from './model.js';

const SCRIPT_SAMPLES: SpikeExample[] = [
  'el-GR-smoke-test.routine.json',
  'bg-BG-smoke-test.routine.json',
];

async function model(example: SpikeExample) {
  return toRenderModel(await loadRoutine(example));
}

/** Renders once per fresh engine, so no state carries over between runs. */
async function renderFresh(
  create: () => Promise<SpikeEngine>,
  example: SpikeExample,
  runs: number,
) {
  const input = await model(example);
  const outputs: Buffer[] = [];
  for (let run = 0; run < runs; run++) {
    const engine = await create();
    try {
      outputs.push(await engine.render(input));
    } finally {
      await engine.close();
    }
  }
  return outputs;
}

async function expectGlyphs(engine: SpikeEngine, example: SpikeExample) {
  const input = await model(example);
  const inspection = await inspectPdf(await engine.render(input));
  // Only the spike font is embedded: no fallback to engine or system fonts.
  expect(inspection.fonts).toEqual(['NotoSans-Bold', 'NotoSans-Regular']);
  for (const step of input.steps) expect(inspection.text).toContain(step.label);
  expect(inspection.text).toContain(input.title);
}

describe('spike model', () => {
  it('maps the nl-BE example onto vertical-strip A4 with every step', async () => {
    const input = await model('nl-BE-ochtend.routine.json');
    expect(input.paper).toEqual({ widthMm: 210, heightMm: 297 });
    expect(input.steps.map((s) => s.label)).toContain('Fiets naar school');
    expect(input.timestamp).toBe('2026-10-30T07:47:12+01:00');
  });

  it('builds deterministic, distinct fixture PNGs', () => {
    expect(fixturePng(1).subarray(1, 4).toString('latin1')).toBe('PNG');
    expect(sha256(fixturePng(1))).toBe(sha256(fixturePng(1)));
    expect(sha256(fixturePng(1))).not.toBe(sha256(fixturePng(2)));
  });

  it('escapes labels in the HTML template', async () => {
    const input = await model('nl-BE-ochtend.routine.json');
    const first = input.steps[0];
    if (!first) throw new Error('no steps');
    const html = toHtml(
      { ...input, steps: [{ ...first, label: '<b>&</b>' }] },
      { regular: Buffer.alloc(0), bold: Buffer.alloc(0) },
    );
    expect(html).toContain('&lt;b&gt;&amp;&lt;/b&gt;');
  });

  it.each(SCRIPT_SAMPLES)('spike font covers every character of %s', async (example) => {
    const input = await model(example);
    const font = await readFile(FONT_FILES.regular);
    const text = [input.title, ...input.steps.map((s) => s.label)].join(' ');
    expect(missingGlyphs(font, text)).toEqual([]);
  });
});

describe('typst engine', () => {
  it('renders the nl-BE vertical strip on one A4 page', async () => {
    const [pdf] = await renderFresh(createTypstEngine, 'nl-BE-ochtend.routine.json', 1);
    if (!pdf) throw new Error('no output');
    const inspection = await inspectPdf(pdf);
    expect(inspection.pages).toBe(1);
    expect(inspection.pageSizeMm).toEqual([210, 297]);
  });

  it('gives byte-identical PDFs across 3 runs', async () => {
    const outputs = await renderFresh(createTypstEngine, 'nl-BE-ochtend.routine.json', 3);
    expect(new Set(outputs.map(sha256)).size).toBe(1);
  });

  it.each(SCRIPT_SAMPLES)('renders %s with the embedded font only', async (example) => {
    const engine = await createTypstEngine();
    try {
      await expectGlyphs(engine, example);
    } finally {
      await engine.close();
    }
  });
});

// Local only: needs an installed Chrome (SPIKE_CHROME_PATH or the macOS default path).
const runChromium = !process.env.CI && existsSync(chromePath());

describe.skipIf(!runChromium)('chromium engine (local only)', () => {
  it('renders the nl-BE vertical strip on one A4 page', async () => {
    const [pdf] = await renderFresh(createChromiumEngine, 'nl-BE-ochtend.routine.json', 1);
    if (!pdf) throw new Error('no output');
    const inspection = await inspectPdf(pdf);
    expect(inspection.pages).toBe(1);
    // Chrome rounds the A4 width to 595.2 pt (209.9 mm).
    expect(inspection.pageSizeMm[0]).toBeCloseTo(210, 0);
    expect(inspection.pageSizeMm[1]).toBe(297);
  }, 30_000);

  it('differs across 3 runs only in the PDF dates', async () => {
    const outputs = await renderFresh(createChromiumEngine, 'nl-BE-ochtend.routine.json', 3);
    expect(new Set(outputs.map((pdf) => sha256(maskDates(pdf)))).size).toBe(1);
  }, 60_000);

  it.each(SCRIPT_SAMPLES)(
    'renders %s with the embedded font only',
    async (example) => {
      const engine = await createChromiumEngine();
      try {
        await expectGlyphs(engine, example);
      } finally {
        await engine.close();
      }
    },
    30_000,
  );
});
