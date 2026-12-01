import type { Paper, Routine, Step } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, type TestLibrary } from '../testing/fixture-library.js';
import { expectCardsClearOfFooter } from '../testing/layout.js';
import { inspectPdf } from '../testing/pdf.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { buildRenderModel } from './model.js';
import { createRenderer } from './renderer.js';
import { ROW, type HorizontalRowModel } from './row.js';

let lib: TestLibrary;
let engine: TypstEngine;
let ochtend: Routine;

beforeAll(async () => {
  lib = await loadTestLibrary();
  engine = await createTypstEngine();
  ochtend = lib.rebind(await loadExample('nl-BE-ochtend.routine.json'));
});
afterAll(() => engine.close());

const A4_LANDSCAPE: Paper = { size: 'A4', orientation: 'landscape' };
const A5_LANDSCAPE: Paper = { size: 'A5', orientation: 'landscape' };

function row(
  routine: Routine,
  paper: Paper = A4_LANDSCAPE,
  extra: Partial<Routine['layout']> = {},
) {
  return {
    ...routine,
    layout: { ...routine.layout, template: 'horizontal-row', paper, ...extra },
  } satisfies Routine;
}

function withSteps(routine: Routine, count: number, edit: (s: Step) => Step = (s) => s): Routine {
  const steps = Array.from({ length: count }, (_, i) => {
    const step = routine.steps[i % routine.steps.length] as Step;
    return edit({ ...step, id: `n${i + 1}` });
  });
  return { ...routine, steps: steps as Routine['steps'] };
}

async function model(routine: Routine): Promise<HorizontalRowModel> {
  const built = await buildRenderModel(routine, lib);
  if (built.model.template !== 'horizontal-row') throw new Error('not a row');
  return built.model;
}

const render = (routine: Routine) => createRenderer({ ...lib, engine }).render(routine);

describe('horizontal-row model', () => {
  it('puts the 7-step morning in one row on A4 landscape', async () => {
    const m = await model(row(ochtend));
    expect(m.templateVersion).toBe('1.0.0');
    expect(m.pages).toHaveLength(1);
    expect(m.pages[0]?.cards.map((c) => c.stepId)).toEqual([
      's1',
      's2',
      's3',
      's4',
      's5',
      's6',
      's7',
    ]);
    // 277 mm of content, 7 cards and 6 gaps of 3 mm.
    expect(m.cardWidthMm).toBeCloseTo((277 - 6 * ROW.gapMm) / 7, 5);
    expect(m.symbolMm).toBeCloseTo(m.cardWidthMm - 2 * ROW.cardInsetMm, 5);
    expect(m.bands).toEqual({ time: true, done: true });
    expect(m.pages[0]?.credits).toEqual([
      'Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)',
    ]);
  });

  it('splits the morning over two A5 landscape pages, 5 and 2, with credits per page', async () => {
    const m = await model(row(ochtend, A5_LANDSCAPE));
    expect(m.pages.map((p) => p.cards.length)).toEqual([5, 2]);
    // Step 7 is a parent photo: page 2 still has step 6 from the set.
    expect(m.pages[1]?.credits).toHaveLength(1);
  });

  it('caps a page at 8 cards', async () => {
    const wide: Paper = { size: 'custom', widthMm: 1000, heightMm: 210 };
    const m = await model(row(withSteps(ochtend, 12), wide));
    expect(m.pages.map((p) => p.cards.length)).toEqual([8, 4]);
  });

  it('gives a short routine wide cards, with the symbol capped at 60 mm', async () => {
    const short = { ...ochtend, steps: ochtend.steps.slice(0, 3) as Routine['steps'] };
    const m = await model(row(short));
    expect(m.cardWidthMm).toBeCloseTo((277 - 2 * ROW.gapMm) / 3, 5);
    expect(m.symbolMm).toBe(ROW.maxSymbolMm);
  });

  it('shrinks the symbol on short paper, down to 30 mm', async () => {
    const low: Paper = { size: 'custom', widthMm: 297, heightMm: 130 };
    const short = { ...ochtend, steps: ochtend.steps.slice(0, 3) as Routine['steps'] };
    const m = await model(row(short, low));
    expect(m.symbolMm).toBeLessThan(m.cardWidthMm - 2 * ROW.cardInsetMm);
    expect(m.symbolMm).toBeGreaterThanOrEqual(ROW.minSymbolMm);
  });

  it('refuses paper narrower than 3 cards and paper too low for a 30 mm symbol', async () => {
    for (const paper of [
      { size: 'custom', widthMm: 100, heightMm: 297 },
      { size: 'custom', widthMm: 297, heightMm: 80 },
    ] as const) {
      await expect(buildRenderModel(row(ochtend, paper), lib)).rejects.toMatchObject({
        code: 'paper-too-small',
      });
    }
  });

  it('drops the time and done bands when no card needs them', async () => {
    const options = { showTimes: false, doneBox: false };
    const m = await model(row(ochtend, A4_LANDSCAPE, { options }));
    expect(m.bands).toEqual({ time: false, done: false });
  });

  it('makes cards without labels only as tall as the symbol and inset', async () => {
    const labelled = await model(row(ochtend));
    expect(labelled.cardHeightMm).toBeCloseTo(
      labelled.symbolMm + 2 * ROW.cardInsetMm + ROW.labelGapMm + ROW.labelMm,
      5,
    );
    const bare = await model(row(ochtend, A4_LANDSCAPE, { options: { showLabels: false } }));
    expect(bare.cardHeightMm).toBeCloseTo(bare.symbolMm + 2 * ROW.cardInsetMm, 5);
  });

  it('passes the reading direction to the template', async () => {
    expect((await model(row(ochtend))).dir).toBe('ltr');
    expect((await model(row(ochtend, A4_LANDSCAPE, { direction: 'rtl' }))).dir).toBe('rtl');
  });
});

describe('Renderer.render horizontal-row', () => {
  it('renders the morning on A4 landscape with labels, times, done boxes and footer', async () => {
    const result = await render(row(ochtend));
    const pdf = await inspectPdf(result.pdf);
    expect(result).toMatchObject({ template: 'horizontal-row', templateVersion: '1.0.0' });
    expect(pdf.pageSizesMm).toEqual([[297, 210]]);
    const text = pdf.pageTexts[0] ?? '';
    for (const word of ['Ochtend', 'Opstaan', 'Tanden poetsen', '07:00', '08:10']) {
      expect(text).toContain(word);
    }
    expect(text).toContain('Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)');
    expect(text).toContain('Gemaakt met picto-routines');
    expect(result.layout[0]?.cards).toHaveLength(7);
    expect(result.layout[0]?.doneBoxes).toBe(7);
    expect(result.layout[0]?.cutLines).toBe(6);
    expectCardsClearOfFooter(result, 297);
  });

  it('runs the cut lines between the cards from card top to card bottom', async () => {
    const page = (await render(row(ochtend))).layout[0];
    const bottom = Math.max(...(page?.cards ?? []).map((c) => c.bottom));
    expect(page?.lowestCutLine ?? 0).toBeCloseTo(bottom, 1);
  });

  it('reads left to right for ltr: step 1 at the left edge', async () => {
    const cards = (await render(row(ochtend))).layout[0]?.cards ?? [];
    const lefts = cards.map((c) => c.left);
    expect(lefts).toEqual([...lefts].sort((a, b) => a - b));
    expect(lefts[0]).toBeCloseTo(ROW.marginMm, 1);
  });

  it('mirrors the row for rtl: step 1 at the right edge', async () => {
    const result = await render(row(ochtend, A4_LANDSCAPE, { direction: 'rtl' }));
    const cards = result.layout[0]?.cards ?? [];
    const lefts = cards.map((c) => c.left);
    expect(lefts).toEqual([...lefts].sort((a, b) => b - a));
    expect(cards[0]?.right).toBeCloseTo(297 - ROW.marginMm, 1);
    expectCardsClearOfFooter(result, 297);
  });

  it('puts the footer on both A5 landscape pages, clear of the cards', async () => {
    const result = await render(row(ochtend, A5_LANDSCAPE));
    const pdf = await inspectPdf(result.pdf);
    expect(pdf.pages).toBe(2);
    for (const text of pdf.pageTexts) {
      expect(text).toContain('Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)');
    }
    expectCardsClearOfFooter(result, 210);
  });

  it('keeps long labels within 2 lines on narrow cards, and the planned pages', async () => {
    const long = 'Heel lange omschrijving van een stap die zeker over meer dan twee regels loopt';
    const result = await render(row(withSteps(ochtend, 8, (s) => ({ ...s, label: long }))));
    expect(result.pageCount).toBe(2);
    const labels = result.layout.flatMap((p) => p.labels);
    expect(labels).toHaveLength(8);
    for (const label of labels) {
      expect(label.lines).toBeLessThanOrEqual(2);
      expect(label.size).toBeGreaterThanOrEqual(12);
    }
    expect(labels.some((l) => l.truncated)).toBe(true);
    expectCardsClearOfFooter(result, 297);
  });

  it('reports a single word too wide for the card as truncated, within 2 lines at 12 pt or more', async () => {
    const token = 'Ontbijttafelafruimdienstverleningsplicht';
    expect(token).toHaveLength(40);
    const result = await render(row(withSteps(ochtend, 8, (s) => ({ ...s, label: token }))));
    const labels = result.layout.flatMap((p) => p.labels);
    expect(labels).toHaveLength(8);
    for (const label of labels) {
      expect(label.truncated).toBe(true);
      expect(label.lines).toBeLessThanOrEqual(2);
      expect(label.size).toBeGreaterThanOrEqual(12);
    }
  });

  it('prints a label that looks like Typst markup as literal text', async () => {
    const markup = '#set text(fill: red)';
    const steps = ochtend.steps.map((s, i) => (i === 0 ? { ...s, label: markup } : s));
    const result = await render(row({ ...ochtend, steps: steps as Routine['steps'] }));
    expect((await inspectPdf(result.pdf)).pageTexts[0]).toContain(markup);
  });

  it('draws cut lines when the routine leaves cutLines out (schema default true)', async () => {
    const options = { ...ochtend.layout.options };
    delete options.cutLines;
    const result = await render(row(ochtend, A4_LANDSCAPE, { options }));
    expect(result.layout[0]?.cutLines).toBe(6);
  });

  it('draws no done boxes, times or cut lines when they are off', async () => {
    const options = { showTimes: false, doneBox: false, cutLines: false };
    const result = await render(row(ochtend, A4_LANDSCAPE, { options }));
    expect((await inspectPdf(result.pdf)).pageTexts[0]).not.toContain('07:00');
    expect(result.layout[0]?.doneBoxes).toBe(0);
    expect(result.layout[0]?.cutLines).toBe(0);
  });
});
