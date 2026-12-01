import type { Paper, Routine } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, type TestLibrary } from '../testing/fixture-library.js';
import { expectCardsClearOfFooter } from '../testing/layout.js';
import { inspectPdf } from '../testing/pdf.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { CUT_OUT, type CutOutCardsModel } from './cut-out.js';
import { CardsPerPageError } from './errors.js';
import { buildRenderModel } from './model.js';
import { createRenderer } from './renderer.js';

let lib: TestLibrary;
let engine: TypstEngine;
let ochtend: Routine;

beforeAll(async () => {
  lib = await loadTestLibrary();
  engine = await createTypstEngine();
  ochtend = lib.rebind(await loadExample('nl-BE-ochtend.routine.json'));
});
afterAll(() => engine.close());

const A4: Paper = { size: 'A4', orientation: 'portrait' };
const A5: Paper = { size: 'A5', orientation: 'portrait' };

function cutOut(routine: Routine, paper: Paper = A4, options: object = {}, extra = {}): Routine {
  return {
    ...routine,
    layout: {
      ...routine.layout,
      template: 'cut-out-cards',
      paper,
      options: { ...routine.layout.options, ...options },
      ...extra,
    },
  };
}

async function model(routine: Routine): Promise<CutOutCardsModel> {
  const built = await buildRenderModel(routine, lib);
  if (built.model.template !== 'cut-out-cards') throw new Error('not cut-out cards');
  return built.model;
}

const render = (routine: Routine) => createRenderer({ ...lib, engine }).render(routine);

describe('cut-out-cards model', () => {
  it('fits 9 cards on an A4 page by default, 3 by 3, with symbols of at least 50 mm', async () => {
    const m = await model(cutOut(ochtend));
    expect(m.cardsPerPage).toBe(9);
    expect(m.grid).toEqual({ columns: 3, rows: 3 });
    expect(m.symbolMm).toBeGreaterThanOrEqual(CUT_OUT.minSymbolMm);
    expect(m.pages).toHaveLength(1);
  });

  it('prints location copies as extra cards after all steps, in step order', async () => {
    const m = await model(cutOut(ochtend));
    const cards = m.pages.flatMap((p) => p.cards);
    expect(cards.map((c) => c.stepId)).toEqual([
      's1',
      's2',
      's3',
      's4',
      's5',
      's6',
      's7',
      's4',
      's5',
    ]);
    expect(cards.map((c) => c.copy)).toEqual([...Array<boolean>(7).fill(false), true, true]);
    expect(cards[7]?.image).toBe(cards[3]?.image);
    expect(cards[7]?.label).toBe('Ontbijt');
  });

  it('defaults to 4 cards per A5 page, 2 by 2, over 3 pages', async () => {
    const m = await model(cutOut(ochtend, A5));
    expect(m.cardsPerPage).toBe(4);
    expect(m.grid).toEqual({ columns: 2, rows: 2 });
    expect(m.pages.map((p) => p.cards.length)).toEqual([4, 4, 1]);
    // The last page holds the copy of step 5: its credit still prints there.
    expect(m.pages[2]?.credits).toEqual([
      'Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)',
    ]);
  });

  it('honours cardsPerPage, with larger symbols for fewer cards', async () => {
    const nine = await model(cutOut(ochtend));
    const four = await model(cutOut(ochtend, A4, { cardsPerPage: 4 }));
    expect(four.cardsPerPage).toBe(4);
    expect(four.grid).toEqual({ columns: 2, rows: 2 });
    expect(four.pages.map((p) => p.cards.length)).toEqual([4, 4, 1]);
    expect(four.symbolMm).toBeGreaterThan(nine.symbolMm);
    const one = await model(cutOut(ochtend, A4, { cardsPerPage: 1 }));
    expect(one.pages).toHaveLength(9);
    expect(one.grid).toEqual({ columns: 1, rows: 1 });
  });

  it('gives a short routine without cardsPerPage fewer, larger cards', async () => {
    const short = { ...ochtend, steps: ochtend.steps.slice(0, 2) as Routine['steps'] };
    const full = await model(cutOut(ochtend));
    const m = await model(cutOut(short));
    expect(m.cardsPerPage).toBe(2);
    expect(m.pages.map((p) => p.cards.length)).toEqual([2]);
    expect(m.symbolMm).toBeGreaterThan(full.symbolMm);
  });

  it('counts location copies when sizing the grid of a short routine', async () => {
    // s4 and s5 have locationCopy: 5 steps plus 2 copies.
    const short = { ...ochtend, steps: ochtend.steps.slice(0, 5) as Routine['steps'] };
    const m = await model(cutOut(short));
    expect(m.cardsPerPage).toBe(7);
    expect(m.pages).toHaveLength(1);
  });

  it('keeps the grid of cardsPerPage when the routine has fewer cards', async () => {
    const short = { ...ochtend, steps: ochtend.steps.slice(0, 2) as Routine['steps'] };
    const m = await model(cutOut(short, A4, { cardsPerPage: 6 }));
    expect(m.pages).toHaveLength(1);
    expect(m.grid.columns * m.grid.rows).toBeGreaterThanOrEqual(6);
  });

  it('refuses a cardsPerPage whose symbols would be under 50 mm, naming the most that fit', async () => {
    const error = await buildRenderModel(cutOut(ochtend, A4, { cardsPerPage: 24 }), lib).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(CardsPerPageError);
    expect(error).toMatchObject({ code: 'cards-per-page', asked: 24, max: 9 });
  });

  it('refuses a cardsPerPage that is not a whole number of at least 1, instead of looping', async () => {
    for (const cardsPerPage of [0, -1, 2.5]) {
      await expect(
        buildRenderModel(cutOut(ochtend, A4, { cardsPerPage }), lib),
      ).rejects.toMatchObject({ code: 'cards-per-page' });
    }
  });

  it('refuses paper that cannot hold one card with a 50 mm symbol', async () => {
    const tiny: Paper = { size: 'custom', widthMm: 60, heightMm: 90 };
    await expect(buildRenderModel(cutOut(ochtend, tiny), lib)).rejects.toMatchObject({
      code: 'paper-too-small',
    });
  });

  it('prints no times or done boxes on cut-out cards', async () => {
    const m = await model(cutOut(ochtend));
    const cards = m.pages.flatMap((p) => p.cards);
    for (const card of cards) {
      expect(card).not.toHaveProperty('time');
      expect(card).not.toHaveProperty('doneBox');
    }
  });
});

describe('Renderer.render cut-out-cards', () => {
  it('renders 9 cards with labels, two of them location copies, and cut lines', async () => {
    const result = await render(cutOut(ochtend));
    const pdf = await inspectPdf(result.pdf);
    expect(result).toMatchObject({
      template: 'cut-out-cards',
      templateVersion: '1.0.0',
      pageCount: 1,
    });
    const text = pdf.pageTexts[0] ?? '';
    for (const word of ['Ochtend', 'Opstaan', 'Tanden poetsen', 'Fiets naar school']) {
      expect(text).toContain(word);
    }
    expect(text).not.toContain('07:00');
    expect(text).toContain('Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)');
    const cards = result.layout[0]?.cards ?? [];
    expect(cards).toHaveLength(9);
    expect(cards.filter((c) => c.copy)).toHaveLength(2);
    // 3 by 3: two vertical and two horizontal cut lines.
    expect(result.layout[0]?.cutLines).toBe(4);
    expect(result.layout[0]?.doneBoxes).toBe(0);
    for (const card of cards) {
      expect(card.right - card.left).toBeGreaterThanOrEqual(CUT_OUT.minSymbolMm);
    }
    expectCardsClearOfFooter(result, 210);
  });

  it('puts the footer on every A5 page, clear of cards and cut lines', async () => {
    const result = await render(cutOut(ochtend, A5));
    const pdf = await inspectPdf(result.pdf);
    expect(pdf.pages).toBe(3);
    for (const text of pdf.pageTexts) {
      expect(text).toContain('Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)');
      expect(text).toContain('Gemaakt met picto-routines');
    }
    expectCardsClearOfFooter(result, 148);
  });

  it('draws cut lines when the routine leaves cutLines out (schema default true)', async () => {
    const options = { ...ochtend.layout.options };
    delete options.cutLines;
    const routine = cutOut(ochtend);
    const result = await render({ ...routine, layout: { ...routine.layout, options } });
    expect(result.layout[0]?.cutLines).toBe(4);
    expectCardsClearOfFooter(result, 210);
  });

  it('draws no cut lines when they are off', async () => {
    const result = await render(cutOut(ochtend, A4, { cutLines: false }));
    expect(result.layout[0]?.cutLines).toBe(0);
    expect(result.layout[0]?.lowestCutLine).toBeNull();
  });

  it('fills rows in reading order: step 1 top left for ltr, top right for rtl', async () => {
    const ltr = (await render(cutOut(ochtend))).layout[0]?.cards ?? [];
    expect(ltr[0]?.left).toBeCloseTo(CUT_OUT.marginMm, 1);
    expect(ltr[1]?.left ?? 0).toBeGreaterThan(ltr[0]?.left ?? 0);
    const rtl =
      (await render(cutOut(ochtend, A4, {}, { direction: 'rtl' }))).layout[0]?.cards ?? [];
    expect(rtl[0]?.right).toBeCloseTo(210 - CUT_OUT.marginMm, 1);
    expect(rtl[1]?.left ?? 0).toBeLessThan(rtl[0]?.left ?? 0);
  });
});
