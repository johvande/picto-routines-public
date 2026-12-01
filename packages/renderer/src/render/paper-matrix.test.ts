// PDF-05 on every template: A4, Letter and A5 in portrait and landscape plus custom sizes,
// the 10 mm safe margin (layout probes and the rasterised PDF), and the cut-line toggle.
import type { Paper, Routine } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExample, unpinned } from '../testing/examples.js';
import { loadTestLibrary, type TestLibrary } from '../testing/fixture-library.js';
import { expectBlankMargin, expectInsideSafeMargin } from '../testing/layout.js';
import { inspectPdf } from '../testing/pdf.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { TEMPLATES, type TemplateId } from './model.js';
import { paperSizeMm } from './paper.js';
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

const render = (routine: Routine) => createRenderer({ ...lib, engine }).render(routine);

const TEMPLATE_IDS = Object.keys(TEMPLATES) as TemplateId[];

const PAPERS: [string, Paper][] = [
  ...(['A4', 'Letter', 'A5'] as const).flatMap((size) =>
    (['portrait', 'landscape'] as const).map((orientation): [string, Paper] => [
      `${size} ${orientation}`,
      { size, orientation },
    ]),
  ),
  ['custom 160 x 230 mm', { size: 'custom', widthMm: 160, heightMm: 230 }],
  ['custom 1000 x 700 mm', { size: 'custom', widthMm: 1000, heightMm: 700 }],
];

/** Paper a template refuses by design: it cannot keep the minimum sizes (A11Y-03). */
const REFUSED = new Set(['now-next/A5 portrait', 'now-next/custom 160 x 230 mm']);

function on(template: TemplateId, paper: Paper, cutLines?: boolean, plain = false): Routine {
  // Left out unless asked, so the schema default (true) applies.
  const example = { ...ochtend.layout.options };
  delete example.cutLines;
  // Plain: no time or done-box columns, so the cards themselves reach the content edges.
  const options = plain ? { ...example, showTimes: false, doneBox: false } : example;
  return {
    ...ochtend,
    layout: {
      // The example pins template version 1.0.0; this checks the current versions (1.1.0
      // draws frames inside the card box, 1.0.0 keeps its bytes for routines that pin it).
      ...unpinned(ochtend.layout),
      template,
      paper,
      options: cutLines === undefined ? options : { ...options, cutLines },
    },
  };
}

describe.each(TEMPLATE_IDS)('%s paper and safe margin', (template) => {
  it.each(
    PAPERS.flatMap(([name, paper]) => [
      [name, paper, false] as const,
      [`${name}, plain`, paper, true] as const,
    ]),
  )('%s: right page size, nothing in the 10 mm margin', async (label, paper, plain) => {
    const name = label.replace(/, plain$/u, '');
    const routine = on(template, paper, undefined, plain);
    if (REFUSED.has(`${template}/${name}`)) {
      await expect(render(routine)).rejects.toMatchObject({ code: 'paper-too-small' });
      return;
    }
    const result = await render(routine);
    const size = paperSizeMm(paper);
    const { pageSizesMm } = await inspectPdf(result.pdf);
    for (const [w, h] of pageSizesMm) {
      expect(w).toBeCloseTo(size.widthMm, 0);
      expect(h).toBeCloseTo(size.heightMm, 0);
    }
    expectInsideSafeMargin(result, size);
    await expectBlankMargin(result.pdf, size);
  });

  it.each([
    ['A4 portrait', { size: 'A4', orientation: 'portrait' }],
    ['A4 landscape', { size: 'A4', orientation: 'landscape' }],
  ] as const)(
    '%s, rtl: nothing in the 10 mm margin when the layout is mirrored',
    async (_, paper) => {
      const routine = on(template, paper, true, true);
      const result = await render({ ...routine, layout: { ...routine.layout, direction: 'rtl' } });
      const size = paperSizeMm(paper);
      expectInsideSafeMargin(result, size);
      await expectBlankMargin(result.pdf, size);
    },
  );

  it('refuses custom paper of 50 x 50 mm, the smallest the schema allows', async () => {
    await expect(
      render(on(template, { size: 'custom', widthMm: 50, heightMm: 50 })),
    ).rejects.toMatchObject({ code: 'paper-too-small' });
  });
});

describe('cut-line toggle', () => {
  const paperFor: Record<TemplateId, Paper> = {
    'vertical-strip': { size: 'A4', orientation: 'portrait' },
    'horizontal-row': { size: 'A4', orientation: 'landscape' },
    'cut-out-cards': { size: 'A4', orientation: 'portrait' },
    'now-next': { size: 'A4', orientation: 'landscape' },
  };
  const cutLines = async (template: TemplateId, toggle?: boolean) =>
    (await render(on(template, paperFor[template], toggle))).layout.reduce(
      (sum, p) => sum + p.cutLines,
      0,
    );

  it.each(['vertical-strip', 'horizontal-row', 'cut-out-cards'] as const)(
    '%s draws cut lines when on or left out, and none when off',
    async (template) => {
      expect(await cutLines(template, true)).toBeGreaterThan(0);
      expect(await cutLines(template)).toBe(await cutLines(template, true));
      expect(await cutLines(template, false)).toBe(0);
    },
  );

  it('now-next has no cut lines either way', async () => {
    expect(await cutLines('now-next', true)).toBe(0);
    expect(await cutLines('now-next', false)).toBe(0);
  });
});
