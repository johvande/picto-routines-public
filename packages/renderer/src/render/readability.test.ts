// Readability rules (A11Y-03, template-spec section 4) on every template: minimum symbol
// sizes, labels from 12 pt in at most 2 lines, a warning per cut label, contrast.
import { readFile, readdir } from 'node:fs/promises';
import type { Paper, Routine, Step } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExample, unpinned } from '../testing/examples.js';
import { loadTestLibrary, type TestLibrary } from '../testing/fixture-library.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { RenderError } from './errors.js';
import { buildRenderModel, TEMPLATES, type TemplateId } from './model.js';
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

/** Too long for 2 lines at 12 pt on any card, even the 80 mm now/next ones. */
const LONG = Array(4)
  .fill('Heel lang woord voor een kleine kaart hier en nog veel meer tekst erachter')
  .join(' ');

function variant(
  template: TemplateId,
  paper: Paper,
  edit: (steps: Step[]) => Step[] = (s) => s,
  options: NonNullable<Routine['layout']['options']> = ochtend.layout.options ?? {},
): Routine {
  // Current template versions; the example pins 1.0.0.
  return {
    ...ochtend,
    steps: edit(ochtend.steps.slice()) as Routine['steps'],
    layout: { ...unpinned(ochtend.layout), template, paper, options },
  };
}

const withLabel = (index: number, label: string) => (steps: Step[]) =>
  steps.map((s, i) => (i === index ? { ...s, label } : s));

describe('label warnings', () => {
  it('reports no warnings when every label fits', async () => {
    expect((await render(ochtend)).warnings).toEqual([]);
  });

  it.each([
    ['vertical-strip', { size: 'custom', widthMm: 130, heightMm: 297 }],
    ['horizontal-row', { size: 'A5', orientation: 'landscape' }],
    ['cut-out-cards', { size: 'A5', orientation: 'portrait' }],
    ['now-next', { size: 'A5', orientation: 'landscape' }],
  ] as const)('warns once, by step ID, for a label cut on %s', async (template, paper) => {
    const routine = variant(template, paper, withLabel(1, LONG));
    const result = await render(routine);
    expect(result.warnings).toEqual([{ code: 'label-truncated', stepId: routine.steps[1]?.id }]);
    expect(JSON.stringify(result.warnings)).not.toContain('Heel');
  });

  it('warns once for a cut label whose step also prints a location copy', async () => {
    const routine = variant('cut-out-cards', { size: 'A4', orientation: 'portrait' }, (steps) =>
      withLabel(0, LONG)(steps).map((s, i) => (i === 0 ? { ...s, locationCopy: true } : s)),
    );
    const result = await render(routine);
    const truncated = result.layout.flatMap((p) => p.labels).filter((l) => l.truncated);
    expect(truncated).toHaveLength(2);
    expect(result.warnings).toEqual([{ code: 'label-truncated', stepId: routine.steps[0]?.id }]);
  });

  it.each([
    ['cut-out-cards', { size: 'A4', orientation: 'portrait' }, 4],
    ['horizontal-row', { size: 'A4', orientation: 'landscape' }, 4],
    // Side by side: page 1 shows steps 1 (now) and 2 (next); step 2 is cut.
    ['now-next', { size: 'A4', orientation: 'landscape' }, 1],
  ] as const)(
    'names the right step for rtl on %s, where cards are laid out right to left',
    async (template, paper, index) => {
      const routine = variant(template, paper, withLabel(index, LONG));
      const result = await render({ ...routine, layout: { ...routine.layout, direction: 'rtl' } });
      expect(result.warnings).toEqual([
        { code: 'label-truncated', stepId: routine.steps[index]?.id },
      ]);
    },
  );
});

/** Minimum symbol sizes of template-spec section 4. */
const MIN_SYMBOL_MM: Record<TemplateId, number> = {
  'vertical-strip': 30,
  'horizontal-row': 30,
  'cut-out-cards': 50,
  'now-next': 80,
};

const PRESETS = (['A4', 'Letter', 'A5'] as const).flatMap((size) =>
  (['portrait', 'landscape'] as const).map((orientation): Paper => ({ size, orientation })),
);

describe('minimum sizes on every template, preset and orientation', () => {
  const cases = (Object.keys(TEMPLATES) as TemplateId[]).flatMap((t) =>
    PRESETS.map((p) => [t, `${p.size} ${'orientation' in p ? p.orientation : ''}`, p] as const),
  );

  it.each(cases)(
    '%s on %s: symbols and labels keep the minimum, or the paper is refused',
    async (template, _, paper) => {
      const routine = variant(template, paper, withLabel(2, LONG));
      let result;
      try {
        result = await render(routine);
      } catch (error) {
        expect(error).toBeInstanceOf(RenderError);
        expect(error).toMatchObject({ code: 'paper-too-small' });
        return;
      }
      const { model } = await buildRenderModel(routine, lib);
      const symbolMm = 'symbolMm' in model ? model.symbolMm : model.geometry.symbolMm;
      expect(symbolMm).toBeGreaterThanOrEqual(MIN_SYMBOL_MM[template]);
      const labels = result.layout.flatMap((p) => p.labels);
      expect(labels.length).toBeGreaterThan(0);
      for (const label of labels) {
        expect(label.size).toBeGreaterThanOrEqual(12);
        expect(label.lines).toBeLessThanOrEqual(2);
      }
      // A warning exactly when some label was cut.
      expect(result.warnings.some((w) => w.code === 'label-truncated')).toBe(
        labels.some((l) => l.truncated),
      );
    },
  );
});

/** WCAG relative luminance of an sRGB hex colour. */
function luminance(hex: string): number {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Every template and library version folder that defines the text ink. */
const INK_FILES = [
  ...['1.0.0', '1.1.0', '1.2.0'].map((v) => `templates/lib/${v}/common.typ`),
  ...Object.values(TEMPLATES['vertical-strip'].versions),
];

describe('contrast', () => {
  it('covers every vertical-strip version and library version on disk', async () => {
    const libs = await readdir(new URL('../../templates/lib/', import.meta.url));
    expect(INK_FILES.filter((f) => f.startsWith('templates/lib/')).length).toBe(libs.length);
  });

  it.each(INK_FILES)(
    '%s prints text in ink with at least 7:1 against white paper',
    async (path) => {
      const source = await readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
      const ink = /#let ink = rgb\("#([0-9a-f]{6})"\)/iu.exec(source)?.[1];
      expect(ink).toBeDefined();
      const ratio = (1 + 0.05) / (luminance(ink ?? '') + 0.05);
      expect(ratio).toBeGreaterThanOrEqual(7);
    },
  );
});
