import type { Paper, Routine } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExample, unpinned } from '../testing/examples.js';
import { loadTestLibrary, type TestLibrary } from '../testing/fixture-library.js';
import { inspectPdf } from '../testing/pdf.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { buildRenderModel } from './model.js';
import { createRenderer } from './renderer.js';

// The "how to use your cards" page (layout.options.howToPage, template version 1.2.0).

let lib: TestLibrary;
let engine: TypstEngine;
let ochtend: Routine;

beforeAll(async () => {
  lib = await loadTestLibrary();
  engine = await createTypstEngine();
  const example = lib.rebind(await loadExample('nl-BE-ochtend.routine.json'));
  ochtend = { ...example, layout: unpinned(example.layout) };
});
afterAll(() => engine.close());

const A4: Paper = { size: 'A4', orientation: 'portrait' };
const A4_LANDSCAPE: Paper = { size: 'A4', orientation: 'landscape' };
const A5: Paper = { size: 'A5', orientation: 'portrait' };

function withHowTo(
  template: Routine['layout']['template'],
  paper: Paper,
  extra: Partial<Routine['layout']> = {},
  routine: Routine = ochtend,
): Routine {
  return {
    ...routine,
    layout: { ...routine.layout, template, paper, options: { howToPage: true }, ...extra },
  } satisfies Routine;
}

const render = (routine: Routine) => createRenderer({ ...lib, engine }).render(routine);

describe('how-to page (howToPage)', () => {
  it.each([
    ['vertical-strip', A4],
    ['horizontal-row', A4_LANDSCAPE],
    ['cut-out-cards', A4],
    ['now-next', A4_LANDSCAPE],
    ['vertical-strip', A5],
  ] as const)('%s on %o adds one last page with the tips', async (template, paper) => {
    const off = await render({
      ...withHowTo(template, paper),
      layout: { ...withHowTo(template, paper).layout, options: {} },
    });
    const on = await render(withHowTo(template, paper));
    expect(on.templateVersion).toBe('1.2.0');
    expect(on.pageCount).toBe(off.pageCount + 1);
    const pdf = await inspectPdf(on.pdf);
    const last = pdf.pageTexts.at(-1) ?? '';
    expect(last).toContain('Zo gebruik je de kaarten');
    expect(last).toContain('ooghoogte');
    expect(last).toContain('klittenband');
    // The footer stays on every page (PDF-03): app line and the routine's credits.
    expect(last).toContain('Gemaakt met picto-routines');
    expect(last).toContain('Placeholder symbols generated for development (CC0 1.0)');
  });

  it('is off by default, and older template versions ignore it', async () => {
    const off = await buildRenderModel(
      { ...ochtend, layout: { ...ochtend.layout, options: {} } },
      lib,
    );
    expect(off.model.howTo).toBeUndefined();
    const pinned = await buildRenderModel(
      withHowTo('vertical-strip', A4, { templateVersion: '1.1.0' }),
      lib,
    );
    expect(pinned.model.howTo).toBeUndefined();
  });

  it('prints in the routine locale', async () => {
    const en = await render(withHowTo('vertical-strip', A4, {}, { ...ochtend, locale: 'en-IE' }));
    const last = (await inspectPdf(en.pdf)).pageTexts.at(-1) ?? '';
    expect(last).toContain('How to use your cards');
    expect(last).toContain('Velcro');
  });
});
