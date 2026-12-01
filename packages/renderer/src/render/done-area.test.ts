import type { Paper, Routine } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, type TestLibrary } from '../testing/fixture-library.js';
import { inspectPdf } from '../testing/pdf.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { DONE_AREA_STEP_ID } from './done-area.js';
import { buildRenderModel, type RenderModel } from './model.js';
import { createRenderer } from './renderer.js';

// The "Klaar" card after the last step (layout.options.doneArea).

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
const A4_LANDSCAPE: Paper = { size: 'A4', orientation: 'landscape' };

function withLayout(
  template: Routine['layout']['template'],
  paper: Paper,
  options: NonNullable<Routine['layout']['options']> = { doneArea: true },
  routine: Routine = ochtend,
): Routine {
  return { ...routine, layout: { ...routine.layout, template, paper, options } } satisfies Routine;
}

/** Step IDs in print order, whatever the template calls its items. */
function stepIds(model: RenderModel): string[] {
  switch (model.template) {
    case 'vertical-strip':
      return model.pages.flatMap((p) => p.rows.map((r) => r.stepId));
    case 'horizontal-row':
      return model.pages.flatMap((p) => p.cards.map((c) => c.stepId));
    case 'cut-out-cards':
      // Location copies follow the routine; the Klaar card ends the routine itself.
      return model.pages.flatMap((p) => p.cards.filter((c) => !c.copy).map((c) => c.stepId));
    case 'now-next':
      return model.pages.flatMap((p) => [p.now.stepId, ...(p.next ? [p.next.stepId] : [])]);
  }
}

const render = (routine: Routine) => createRenderer({ ...lib, engine }).render(routine);

describe('Klaar card (doneArea)', () => {
  it.each([
    ['vertical-strip', A4],
    ['horizontal-row', A4_LANDSCAPE],
    ['cut-out-cards', A4],
  ] as const)('%s puts it after the last step, labelled Klaar', async (template, paper) => {
    const { model } = await buildRenderModel(withLayout(template, paper), lib);
    const ids = stepIds(model);
    expect(ids.at(-1)).toBe(DONE_AREA_STEP_ID);
    expect(ids.slice(0, -1)).toEqual(ochtend.steps.map((s) => s.id));
    const pdf = await inspectPdf((await render(withLayout(template, paper))).pdf);
    expect(pdf.pageTexts.join(' ')).toContain('Klaar');
  });

  it('is off by default and never on now-next', async () => {
    const off = await buildRenderModel(withLayout('vertical-strip', A4, {}), lib);
    expect(stepIds(off.model)).not.toContain(DONE_AREA_STEP_ID);
    const nowNext = await buildRenderModel(withLayout('now-next', A4_LANDSCAPE), lib);
    expect(stepIds(nowNext.model)).not.toContain(DONE_AREA_STEP_ID);
  });

  it('adds no credit line: its picture is drawn by the app', async () => {
    const off = await buildRenderModel(withLayout('cut-out-cards', A4, {}), lib);
    const on = await buildRenderModel(withLayout('cut-out-cards', A4), lib);
    const credits = (m: RenderModel) => [...new Set(m.pages.flatMap((p) => p.credits))];
    expect(credits(on.model)).toEqual(credits(off.model));
  });

  it('prints in English as "All done", and without a word when labels are off', async () => {
    const en = await render(
      withLayout(
        'vertical-strip',
        A4,
        { doneArea: true },
        {
          ...ochtend,
          locale: 'en-IE',
        },
      ),
    );
    expect((await inspectPdf(en.pdf)).pageTexts.at(-1)).toContain('All done');
    const bare = await render(
      withLayout('vertical-strip', A4, { doneArea: true, showLabels: false }),
    );
    expect((await inspectPdf(bare.pdf)).pageTexts.join(' ')).not.toContain('Klaar');
  });
});
