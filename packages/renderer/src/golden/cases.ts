// Golden cases (template-spec section 6, QA-04). Each renders a schema example, pointed at
// the symbol set of the `test` profile. Adding or changing a case means running
// `pnpm --filter @picto/renderer golden:update` and reviewing the new PDF and PNGs.
import { fileURLToPath } from 'node:url';
import type { Paper, Routine, Step } from '@picto/schema';
import type { TemplateId } from '../render/templates.js';
import { loadExample, unpinned } from '../testing/examples.js';
import type { TestLibrary } from '../testing/fixture-library.js';

export const GOLDEN_DIR = fileURLToPath(new URL('../../golden/', import.meta.url));

export interface GoldenCase {
  /** File stem under golden/<template>/. */
  name: string;
  template: TemplateId;
  build(lib: TestLibrary): Promise<Routine>;
}

const strip = (routine: Routine, options: NonNullable<Routine['layout']['options']>): Routine => ({
  ...routine,
  layout: {
    ...routine.layout,
    template: 'vertical-strip',
    paper: { size: 'A4', orientation: 'portrait' },
    options,
  },
});

async function ochtend(lib: TestLibrary) {
  return lib.rebind(await loadExample('nl-BE-ochtend.routine.json'));
}

export const GOLDEN_CASES: readonly GoldenCase[] = [
  {
    name: 'nl-BE-ochtend',
    template: 'vertical-strip',
    // The example as written: times, done box, cut lines, A4 portrait.
    build: ochtend,
  },
  {
    name: 'nl-BE-ochtend-plain',
    template: 'vertical-strip',
    build: async (lib) =>
      strip(await ochtend(lib), {
        showTimes: false,
        showLabels: true,
        doneBox: false,
        cutLines: false,
      }),
  },
  {
    name: 'nl-BE-ochtend-symbols-only',
    template: 'vertical-strip',
    build: async (lib) =>
      strip(await ochtend(lib), {
        showTimes: true,
        showLabels: false,
        doneBox: true,
        cutLines: false,
      }),
  },
  {
    name: 'nl-BE-lang',
    template: 'vertical-strip',
    // 12 steps: two pages, footer on both.
    build: async (lib) => {
      const routine = await ochtend(lib);
      const steps = Array.from({ length: 12 }, (_, i) => ({
        ...(routine.steps[i % routine.steps.length] as Step),
        id: `n${i + 1}`,
      }));
      return { ...routine, steps: steps as Routine['steps'] };
    },
  },
  ...(
    [
      ['letter', { size: 'Letter', orientation: 'portrait' }],
      ['a5', { size: 'A5', orientation: 'portrait' }],
      ['a4-landscape', { size: 'A4', orientation: 'landscape' }],
    ] as const
  ).map(([suffix, paper]): GoldenCase => ({
    // Same strip on the other paper presets (template-spec section 6: per paper size).
    name: `nl-BE-ochtend-${suffix}`,
    template: 'vertical-strip',
    build: async (lib) => {
      const routine = await ochtend(lib);
      return { ...routine, layout: { ...routine.layout, paper } };
    },
  })),
  {
    name: 'el-GR-smoke-test',
    template: 'vertical-strip',
    build: async (lib) =>
      strip(lib.rebind(await loadExample('el-GR-smoke-test.routine.json')), {
        showTimes: true,
        doneBox: true,
      }),
  },
  {
    name: 'bg-BG-smoke-test',
    template: 'vertical-strip',
    build: async (lib) =>
      strip(lib.rebind(await loadExample('bg-BG-smoke-test.routine.json')), {
        showTimes: true,
        doneBox: true,
      }),
  },
  // S-17: the other three templates on A4, Letter and A5 (template-spec section 6), from the
  // nl-BE morning with its options as written (times, done box, cut lines, two location
  // copies). Each template draws the options it supports.
  ...(
    [
      // One row per page; A5 needs two pages.
      ['horizontal-row', 'landscape', 'landscape', 'landscape', 7],
      // 3 by 3 on A4 and Letter, 2 by 2 over three pages on A5; s4 and s5 add copies.
      ['cut-out-cards', 'portrait', 'portrait', 'portrait', 7],
      // Side by side on A4 and A5 landscape, stacked on Letter portrait; 3 steps, 2 pages.
      ['now-next', 'landscape', 'portrait', 'landscape', 3],
    ] as const
  ).flatMap(([template, a4, letter, a5, steps]) =>
    (
      [
        ['a4', { size: 'A4', orientation: a4 }],
        ['letter', { size: 'Letter', orientation: letter }],
        ['a5', { size: 'A5', orientation: a5 }],
      ] as const
    ).map(([suffix, paper]): GoldenCase => ({
      name: `nl-BE-ochtend-${suffix}`,
      template,
      build: async (lib) => {
        const routine = await ochtend(lib);
        return {
          ...routine,
          steps: routine.steps.slice(0, steps) as Routine['steps'],
          layout: { ...routine.layout, template, paper: paper satisfies Paper },
        };
      },
    })),
  ),
  // S-18: template version 1.1.0 (card frames inside the card box, so the 10 mm safe margin
  // stays blank) on A4 for each template, and black-and-white mode. The cases above pin
  // 1.0.0 through the schema example and keep their bytes.
  ...(
    [
      ['vertical-strip', 'portrait', 7],
      ['horizontal-row', 'landscape', 7],
      ['cut-out-cards', 'portrait', 7],
      ['now-next', 'landscape', 3],
    ] as const
  ).map(([template, orientation, steps]): GoldenCase => ({
    name: 'nl-BE-ochtend-a4-1.1.0',
    template,
    build: async (lib) => current(await ochtend(lib), template, orientation, steps),
  })),
  {
    name: 'nl-BE-ochtend-bw-1.1.0',
    template: 'vertical-strip',
    // The fixture set allows modification, so its symbols go through the greyscale filter.
    build: async (lib) => {
      const routine = current(await ochtend(lib), 'vertical-strip', 'portrait', 7);
      return {
        ...routine,
        layout: {
          ...routine.layout,
          options: { ...routine.layout.options, colourMode: 'bw' },
        },
      };
    },
  }, // 1.2.0: the "how to use your cards" page after the cards (layout.options.howToPage), once
  // with vertical-strip's own helpers and once with library 1.2.0. With the option off,
  // 1.2.0 prints the same bytes as 1.1.0 (the a4-1.1.0 cases above render the current version).
  ...(
    [
      ['vertical-strip', 'portrait', 7],
      ['cut-out-cards', 'portrait', 7],
    ] as const
  ).map(([template, orientation, steps]): GoldenCase => ({
    name: 'nl-BE-ochtend-howto-1.2.0',
    template,
    build: async (lib) => {
      const routine = current(await ochtend(lib), template, orientation, steps);
      return {
        ...routine,
        layout: { ...routine.layout, options: { ...routine.layout.options, howToPage: true } },
      };
    },
  })),
];

/** The routine on A4 with the current version of `template` (no pinned version). */
function current(
  routine: Routine,
  template: TemplateId,
  orientation: 'portrait' | 'landscape',
  steps: number,
): Routine {
  return {
    ...routine,
    steps: routine.steps.slice(0, steps) as Routine['steps'],
    layout: { ...unpinned(routine.layout), template, paper: { size: 'A4', orientation } },
  };
}

/** Case names repeat across templates; template plus name is unique. */
export const caseKey = (c: GoldenCase) => `${c.template}/${c.name}`;
export const goldenPdfPath = (c: GoldenCase) => `${GOLDEN_DIR}${c.template}/${c.name}.pdf`;
export const goldenPngPath = (c: GoldenCase, page: number) =>
  `${GOLDEN_DIR}${c.template}/${c.name}.p${page}.png`;
