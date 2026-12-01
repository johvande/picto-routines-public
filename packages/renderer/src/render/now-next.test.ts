import type { Paper, Routine } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, testPhotoPng, type TestLibrary } from '../testing/fixture-library.js';
import { expectCardsClearOfFooter } from '../testing/layout.js';
import { inspectPdf } from '../testing/pdf.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { buildRenderModel } from './model.js';
import { NOW_NEXT, type NowNextModel } from './now-next.js';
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

const A4_LANDSCAPE: Paper = { size: 'A4', orientation: 'landscape' };
const A4_PORTRAIT: Paper = { size: 'A4', orientation: 'portrait' };

function nowNext(routine: Routine, paper: Paper = A4_LANDSCAPE, extra = {}): Routine {
  return { ...routine, layout: { ...routine.layout, template: 'now-next', paper, ...extra } };
}

const firstSteps = (n: number): Routine => ({
  ...ochtend,
  steps: ochtend.steps.slice(0, n) as Routine['steps'],
});

async function model(routine: Routine): Promise<NowNextModel> {
  const built = await buildRenderModel(routine, lib);
  if (built.model.template !== 'now-next') throw new Error('not now-next');
  return built.model;
}

const render = (routine: Routine) => createRenderer({ ...lib, engine }).render(routine);

describe('now-next model', () => {
  it('gives each step its own page as "now", with the following step as "next"', async () => {
    const m = await model(nowNext(ochtend));
    expect(m.pages.map((p) => [p.now.stepId, p.next?.stepId])).toEqual([
      ['s1', 's2'],
      ['s2', 's3'],
      ['s3', 's4'],
      ['s4', 's5'],
      ['s5', 's6'],
      ['s6', 's7'],
    ]);
  });

  it('prints a one-step routine on one page with an empty "next" cell', async () => {
    const m = await model(nowNext(firstSteps(1)));
    expect(m.pages).toHaveLength(1);
    expect(m.pages[0]?.next).toBeNull();
  });

  it('puts the cells side by side on landscape and stacked on portrait, symbols at least 80 mm', async () => {
    const wide = await model(nowNext(ochtend));
    const tall = await model(nowNext(ochtend, A4_PORTRAIT));
    expect(wide.arrangement).toBe('side-by-side');
    expect(tall.arrangement).toBe('stacked');
    for (const m of [wide, tall]) expect(m.symbolMm).toBeGreaterThanOrEqual(NOW_NEXT.minSymbolMm);
    for (const paper of [
      { size: 'Letter', orientation: 'portrait' },
      { size: 'Letter', orientation: 'landscape' },
      { size: 'A5', orientation: 'landscape' },
    ] as const) {
      expect((await model(nowNext(ochtend, paper))).symbolMm).toBeGreaterThanOrEqual(80);
    }
  });

  it('falls back to the other arrangement when the preferred one is under 80 mm', async () => {
    // 180 by 193 mm of content: taller than wide, but stacked cells leave 59.5 mm symbols.
    const square: Paper = { size: 'custom', widthMm: 200, heightMm: 220 };
    const m = await model(nowNext(ochtend, square));
    expect(m.arrangement).toBe('side-by-side');
    expect(m.symbolMm).toBeGreaterThanOrEqual(NOW_NEXT.minSymbolMm);
  });

  it('refuses paper that cannot hold two 80 mm symbols (A5 portrait)', async () => {
    const a5: Paper = { size: 'A5', orientation: 'portrait' };
    await expect(buildRenderModel(nowNext(ochtend, a5), lib)).rejects.toMatchObject({
      code: 'paper-too-small',
    });
  });

  it('takes the headings from the locale messages', async () => {
    expect((await model(nowNext(ochtend))).headings).toEqual({ now: 'Eerst', next: 'Dan' });
    const en = await model(nowNext({ ...ochtend, locale: 'en-IE' }));
    expect(en.headings).toEqual({ now: 'Now', next: 'Next' });
  });

  it('credits the symbols of both cards on a page, and none for photos only', async () => {
    const m = await model(nowNext(ochtend));
    expect(m.pages[5]?.credits).toEqual([
      'Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)',
    ]);
    lib.photos.set('p1', testPhotoPng(1));
    const photos = {
      ...firstSteps(2),
      steps: firstSteps(2).steps.map((s) => ({
        ...s,
        symbol: { kind: 'photo' as const, photoId: 'p1' },
      })) as Routine['steps'],
    };
    expect((await model(nowNext(photos))).pages[0]?.credits).toEqual([]);
  });
});

describe('Renderer.render now-next', () => {
  it('renders two large cells per page with headings, labels and the footer', async () => {
    const result = await render(nowNext(ochtend));
    const pdf = await inspectPdf(result.pdf);
    expect(result).toMatchObject({ template: 'now-next', templateVersion: '1.0.0', pageCount: 6 });
    expect(pdf.pageTexts[0]).toContain('Eerst');
    expect(pdf.pageTexts[0]).toContain('Dan');
    expect(pdf.pageTexts[0]).toContain('Opstaan');
    expect(pdf.pageTexts[0]).toContain('Plassen');
    for (const text of pdf.pageTexts) {
      expect(text).toContain('Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)');
    }
    for (const page of result.layout) {
      expect(page.cards.map((c) => c.role)).toEqual(['now', 'next']);
      for (const card of page.cards) {
        expect(card.right - card.left).toBeGreaterThanOrEqual(NOW_NEXT.minSymbolMm);
      }
    }
    expectCardsClearOfFooter(result, 297);
  });

  it('puts "now" first in reading order: left for ltr, right for rtl, on top when stacked', async () => {
    const [ltrNow, ltrNext] = (await render(nowNext(firstSteps(2)))).layout[0]?.cards ?? [];
    expect(ltrNow?.right ?? 0).toBeLessThan(ltrNext?.left ?? 0);
    const rtl = await render(nowNext(firstSteps(2), A4_LANDSCAPE, { direction: 'rtl' }));
    const [rtlNow, rtlNext] = rtl.layout[0]?.cards ?? [];
    expect(rtlNow?.left ?? 0).toBeGreaterThan(rtlNext?.right ?? 0);
    const stacked = await render(nowNext(firstSteps(2), A4_PORTRAIT));
    const [topNow, topNext] = stacked.layout[0]?.cards ?? [];
    expect(topNow?.bottom ?? 0).toBeLessThan(topNext?.top ?? 0);
    expectCardsClearOfFooter(stacked, 210);
  });

  it('draws only the "now" card for a one-step routine', async () => {
    const result = await render(nowNext(firstSteps(1)));
    expect(result.layout[0]?.cards.map((c) => c.role)).toEqual(['now']);
    expect((await inspectPdf(result.pdf)).pageTexts[0]).toContain('Dan');
  });
});
