import type { Routine, Step } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, type TestLibrary } from '../testing/fixture-library.js';
import { inspectPdf } from '../testing/pdf.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { UnresolvedStepsError } from './errors.js';
import { STRIP } from './model.js';
import { createRenderer, type RenderResult } from './renderer.js';

let lib: TestLibrary;
let engine: TypstEngine;
let ochtend: Routine;

beforeAll(async () => {
  lib = await loadTestLibrary();
  engine = await createTypstEngine();
  ochtend = lib.rebind(await loadExample('nl-BE-ochtend.routine.json'));
});
afterAll(() => engine.close());

const render = (routine: Routine) => createRenderer({ ...lib, engine }).render(routine);

function withSteps(routine: Routine, count: number, edit: (s: Step) => Step = (s) => s): Routine {
  const steps = Array.from({ length: count }, (_, i) => {
    const step = routine.steps[i % routine.steps.length] as Step;
    return edit({ ...step, id: `n${i + 1}` });
  });
  return { ...routine, steps: steps as Routine['steps'] };
}

/** Footer never overlaps cards (ADR-0042): on every page the footer starts below the last row. */
function expectFooterClear(result: RenderResult) {
  expect(result.layout).toHaveLength(result.pageCount);
  for (const page of result.layout) {
    const lastBottom = Math.max(...page.rows.map((r) => r.bottom));
    expect(page.footerTop, `page ${page.page}`).toBeGreaterThan(lastBottom);
    expect(page.footerBottom).toBeGreaterThan(page.footerTop);
    expect(page.footerBottom).toBeLessThanOrEqual(page.pageHeight - STRIP.marginMm + 0.01);
    page.rows.forEach((row, i) => {
      const top =
        STRIP.marginMm + STRIP.titleMm + STRIP.titleGapMm + i * (STRIP.rowMm + STRIP.gapMm);
      expect(row.top).toBeCloseTo(top, 1);
      expect(row.bottom - row.top).toBeCloseTo(STRIP.rowMm, 1);
    });
  }
}

describe('Renderer.render vertical-strip', () => {
  it('renders the nl-BE morning on one A4 page with title, labels, times and footer', async () => {
    const result = await render(ochtend);
    const pdf = await inspectPdf(result.pdf);
    expect(result.pageCount).toBe(1);
    expect(pdf.pages).toBe(1);
    expect(pdf.pageSizesMm).toEqual([[210, 297]]);
    const text = pdf.pageTexts[0] ?? '';
    for (const word of [
      'Ochtend',
      'Opstaan',
      'Tanden poetsen',
      'Fiets naar school',
      '07:00',
      '08:10',
    ]) {
      expect(text).toContain(word);
    }
    expect(text).toContain('Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)');
    expect(text).toContain('Gemaakt met picto-routines');
    expect(result).toMatchObject({
      template: 'vertical-strip',
      templateVersion: '1.0.0',
      typstVersion: '0.14.2',
    });
    expectFooterClear(result);
  });

  it('embeds only the font stack fonts', async () => {
    expect((await inspectPdf((await render(ochtend)).pdf)).fonts).toEqual([
      'NotoSans-Bold',
      'NotoSans-Regular',
    ]);
  });

  it('writes fixed metadata: title and the routine date, no clock', async () => {
    const { info } = await inspectPdf((await render(ochtend)).pdf);
    expect(info['Title']).toBe('Ochtend');
    expect(String(info['CreationDate'])).toContain('20261030064712');
    expect(info['Author']).toBeUndefined();
  });

  it('gives the same bytes for the same routine, fresh or reused engine', async () => {
    const first = (await render(ochtend)).pdf;
    const second = (await render(ochtend)).pdf;
    const fresh = await createTypstEngine();
    try {
      const third = (await createRenderer({ ...lib, engine: fresh }).render(ochtend)).pdf;
      expect(Buffer.compare(first, second)).toBe(0);
      expect(Buffer.compare(first, third)).toBe(0);
    } finally {
      fresh.close();
    }
  });

  it('puts the attribution footer on every page of a two-page strip, clear of the cards', async () => {
    const result = await render(withSteps(ochtend, 12));
    const pdf = await inspectPdf(result.pdf);
    expect(pdf.pages).toBe(2);
    expect(result.layout.map((p) => p.rows.length)).toEqual([7, 5]);
    for (const text of pdf.pageTexts) {
      expect(text).toContain('Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)');
      expect(text).toContain('Gemaakt met picto-routines');
    }
    expectFooterClear(result);
  });

  it('keeps a two-line footer clear of the cards on A4, Letter and A5', async () => {
    const ref = lib.symbolFor('daily.get-up');
    const record = await lib.symbols.get(ref);
    const second = { ...record, setId: 'second-render-set', setVersion: '1' };
    second.licence = { ...record.licence, attribution: 'Second render credit' };
    await lib.repo.insertSet({
      info: { setId: second.setId, setVersion: '1', name: 'Second', licence: second.licence },
      sourceChecksum: 'x',
      importedAt: new Date(0),
      records: [second],
      mappings: [],
    });
    const routine = withSteps(ochtend, 9, (s) =>
      s.id === 'n1' || s.id === 'n9'
        ? {
            ...s,
            symbol: { kind: 'set', setId: second.setId, setVersion: '1', symbolId: ref.symbolId },
          }
        : s,
    );
    for (const paper of [
      { size: 'A4', orientation: 'portrait' },
      { size: 'Letter', orientation: 'portrait' },
      { size: 'A5', orientation: 'portrait' },
    ] as const) {
      const result = await render({ ...routine, layout: { ...routine.layout, paper } });
      const pdf = await inspectPdf(result.pdf);
      expect(pdf.pages).toBe(result.pageCount);
      expect(pdf.pageTexts.at(-1)).toContain('Second render credit');
      expectFooterClear(result);
    }
  });

  it('keeps the planned pages when the title and labels are very long', async () => {
    const long =
      'Heel lange omschrijving van een stap die zeker over meer dan twee regels zou lopen als niets haar inkort';
    const routine = withSteps({ ...ochtend, title: `${long} ${long}` }, 12, (s) => ({
      ...s,
      label: long,
    }));
    const result = await render(routine);
    expect((await inspectPdf(result.pdf)).pages).toBe(2);
    expectFooterClear(result);
  });

  it('draws the options asked for: no times, no labels, no done box', async () => {
    const options = { showTimes: false, showLabels: false, doneBox: false, cutLines: false };
    const result = await render({ ...ochtend, layout: { ...ochtend.layout, options } });
    const text = (await inspectPdf(result.pdf)).pageTexts[0] ?? '';
    expect(text).not.toContain('07:00');
    expect(text).not.toContain('Opstaan');
    expect(text).toContain('Ochtend');
    expect(result.layout[0]?.doneBoxes).toBe(0);
    expect(result.layout[0]?.cutLines).toBe(0);
  });

  it('draws cut lines when the routine leaves cutLines out (schema default true)', async () => {
    const options = { ...ochtend.layout.options };
    delete options.cutLines;
    const result = await render({ ...ochtend, layout: { ...ochtend.layout, options } });
    expect(result.layout[0]?.cutLines).toBe(6);
  });

  it('draws a done box per step that asks for one, and cut lines between cards', async () => {
    const steps = ochtend.steps.map((s, i) => (i < 2 ? { ...s, doneBox: false } : s));
    const result = await render({ ...ochtend, steps: steps as Routine['steps'] });
    expect(result.layout[0]?.doneBoxes).toBe(5);
    expect(result.layout[0]?.cutLines).toBe(6);
    // The strip marks the top of each gap, not the lowest point of its cut line.
    expect(result.layout[0]?.lowestCutLine).toBeNull();
  });

  it('grows the footer for a long wrapping credit and keeps it clear of the cards', async () => {
    const ref = lib.symbolFor('hygiene.toilet');
    const record = await lib.symbols.get(ref);
    const licence = { ...record.licence, attribution: 'Very long credit line. '.repeat(30) };
    const wrap = { ...record, setId: 'wrap-credit-set', setVersion: '1', licence };
    await lib.repo.insertSet({
      info: { setId: wrap.setId, setVersion: '1', name: 'Wrap', licence },
      sourceChecksum: 'x',
      importedAt: new Date(0),
      records: [wrap],
      mappings: [],
    });
    const steps = ochtend.steps.map((s, i) =>
      i === 1
        ? {
            ...s,
            symbol: {
              kind: 'set' as const,
              setId: wrap.setId,
              setVersion: '1',
              symbolId: ref.symbolId,
            },
          }
        : s,
    );
    const result = await render({ ...ochtend, steps: steps as Routine['steps'] });
    expect(result.pageCount).toBe(2);
    expect((await inspectPdf(result.pdf)).pageTexts[0]).toContain('Very long credit line.');
    expectFooterClear(result);
  });

  it('refuses a credit with a word too wide for the footer instead of cutting it', async () => {
    const ref = lib.symbolFor('hygiene.toilet');
    const record = await lib.symbols.get(ref);
    const licence = { ...record.licence, attribution: `See ${'x'.repeat(400)}` };
    const long = { ...record, setId: 'long-credit-set', setVersion: '1', licence };
    await lib.repo.insertSet({
      info: { setId: long.setId, setVersion: '1', name: 'Long', licence },
      sourceChecksum: 'x',
      importedAt: new Date(0),
      records: [long],
      mappings: [],
    });
    const steps = ochtend.steps.map((s, i) =>
      i === 1
        ? {
            ...s,
            symbol: {
              kind: 'set' as const,
              setId: long.setId,
              setVersion: '1',
              symbolId: ref.symbolId,
            },
          }
        : s,
    );
    await expect(render({ ...ochtend, steps: steps as Routine['steps'] })).rejects.toMatchObject({
      code: 'footer-too-long',
    });
  });

  it('keeps labels within 2 lines, shrinking them on narrow paper (template-spec 4)', async () => {
    const narrow = { size: 'custom' as const, widthMm: 130, heightMm: 297 };
    const long = withSteps(ochtend, 7, (s) =>
      s.id === 'n2' ? { ...s, label: 'Heel lang woord voor een kleine kaart hier' } : s,
    );
    const truncated: boolean[][] = [];
    for (const routine of [
      { ...ochtend, layout: { ...ochtend.layout, paper: narrow } },
      { ...long, layout: { ...long.layout, paper: narrow } },
    ]) {
      const result = await render(routine);
      const labels = result.layout.flatMap((p) => p.labels);
      expect(labels).toHaveLength(7);
      for (const label of labels) {
        expect(label.lines).toBeLessThanOrEqual(2);
        expect(label.size).toBeGreaterThanOrEqual(12);
      }
      truncated.push(labels.map((l) => l.truncated));
    }
    // The example labels fit by shrinking; only the very long one is cut at 2 lines.
    expect(truncated[0]?.some(Boolean)).toBe(false);
    expect(truncated[1]?.[1]).toBe(true);
    const wide = (await render(ochtend)).layout[0]?.labels ?? [];
    expect(wide.every((l) => l.size === 20 && l.lines === 1)).toBe(true);
  });

  it('prints a long credit on A5 without refusing, clear of the cards', async () => {
    const ref = lib.symbolFor('meal.breakfast');
    const record = await lib.symbols.get(ref);
    const licence = {
      ...record.licence,
      attribution:
        'Pictograms by an example publisher, used under licence; see the set website for terms of use',
    };
    await lib.repo.insertSet({
      info: { setId: 'a5-credit-set', setVersion: '1', name: 'A5', licence },
      sourceChecksum: 'x',
      importedAt: new Date(0),
      records: [{ ...record, setId: 'a5-credit-set', setVersion: '1', licence }],
      mappings: [],
    });
    const steps = ochtend.steps.map((s, i) =>
      i === 0
        ? {
            ...s,
            symbol: {
              kind: 'set' as const,
              setId: 'a5-credit-set',
              setVersion: '1',
              symbolId: ref.symbolId,
            },
          }
        : s,
    );
    const a5 = { size: 'A5' as const, orientation: 'portrait' as const };
    const result = await render({
      ...ochtend,
      steps: steps as Routine['steps'],
      layout: { ...ochtend.layout, paper: a5 },
    });
    const pdf = await inspectPdf(result.pdf);
    expect(pdf.pageTexts[0]).toContain('see the set website');
    expectFooterClear(result);
  });

  it('refuses a result whose page count differs from the plan', async () => {
    const fake: TypstEngine = {
      version: '0.14.2',
      compile: () => ({ pdf: Buffer.alloc(0), pages: 2, layout: [] }),
      close: () => undefined,
    };
    await expect(createRenderer({ ...lib, engine: fake }).render(ochtend)).rejects.toMatchObject({
      code: 'page-overflow',
    });
  });

  it('tries to start the engine again after a failed start', async () => {
    let calls = 0;
    const createEngine = async () => {
      calls += 1;
      if (calls === 1) throw new Error('engine start failed');
      return engine;
    };
    const renderer = createRenderer({ ...lib, createEngine });
    await expect(renderer.render(ochtend)).rejects.toThrow('engine start failed');
    expect((await renderer.render(ochtend)).pageCount).toBe(1);
    expect(calls).toBe(2);
  });

  it('refuses export of a routine with unresolved steps', async () => {
    const steps = ochtend.steps.map((s, i) =>
      i === 3 ? { ...s, symbol: { kind: 'unresolved' as const } } : s,
    );
    await expect(render({ ...ochtend, steps: steps as Routine['steps'] })).rejects.toBeInstanceOf(
      UnresolvedStepsError,
    );
  });
});
