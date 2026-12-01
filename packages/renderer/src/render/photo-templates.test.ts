// S-26: a parent photo prints in every template (PDF-02) without a credit line (PDF-03,
// symbol-set-spec.md: photos carry no licence footer). Mixed pages credit only their set
// symbols. Real Typst PDFs: the credit text must not be on a photo-only page.
import type { Routine } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, testPhotoPng, type TestLibrary } from '../testing/fixture-library.js';
import { inspectPdf } from '../testing/pdf.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { buildRenderModel } from './model.js';
import { createRenderer } from './renderer.js';

const TEMPLATES = ['vertical-strip', 'horizontal-row', 'cut-out-cards', 'now-next'] as const;

let lib: TestLibrary;
let engine: TypstEngine;
let ochtend: Routine;

beforeAll(async () => {
  lib = await loadTestLibrary();
  engine = await createTypstEngine();
  ochtend = lib.rebind(await loadExample('nl-BE-ochtend.routine.json'));
  lib.photos.set('photo-1', testPhotoPng(2));
});
afterAll(() => engine.close());

const inTemplate = (routine: Routine, template: (typeof TEMPLATES)[number]): Routine => ({
  ...routine,
  layout: { ...routine.layout, template },
});

/** The first `n` steps, every one with the parent photo. */
const photosOnly = (n: number): Routine => ({
  ...ochtend,
  steps: ochtend.steps.slice(0, n).map((s) => ({
    ...s,
    symbol: { kind: 'photo' as const, photoId: 'photo-1' },
  })) as Routine['steps'],
});

/** Every credit line the model plans, over all pages. */
async function credits(routine: Routine): Promise<string[]> {
  const { model } = await buildRenderModel(routine, lib);
  return model.pages.flatMap((p) => p.credits.map((c) => JSON.stringify(c)));
}

describe.each(TEMPLATES)('photo steps in %s (S-26)', (template) => {
  it('plans no credit line for a routine of photos only', async () => {
    expect(await credits(inTemplate(photosOnly(2), template))).toEqual([]);
  });

  it('prints the photo and no credit text on the page', async () => {
    const renderer = createRenderer({ symbols: lib.symbols, assets: lib.assets, engine });
    const withSets = await renderer.render(inTemplate(ochtend, template));
    const withPhotos = await renderer.render(inTemplate(photosOnly(2), template));
    const setText = (await inspectPdf(withSets.pdf)).pageTexts[0] ?? '';
    const photoText = (await inspectPdf(withPhotos.pdf)).pageTexts[0] ?? '';
    // The set page names the test set's credit; the photo page does not.
    const { model } = await buildRenderModel(inTemplate(ochtend, template), lib);
    const credit = model.pages[0]?.credits[0];
    if (!credit) throw new Error('the set page has no credit');
    // One word of the credit line: a wrapped footer keeps whole words.
    const creditWord = credit.split(/\s+/u).find((w) => w.length > 4);
    if (!creditWord) throw new Error('no credit word');
    expect(setText).toContain(creditWord);
    expect(photoText).not.toContain(creditWord);
    expect(photoText).toContain(ochtend.steps[0]?.label ?? '');
    expect(withPhotos.pageCount).toBeGreaterThanOrEqual(1);
  });

  it('credits only the set symbols of a mixed routine', async () => {
    const [first, ...rest] = ochtend.steps;
    if (!first) throw new Error('no steps');
    const mixed: Routine = {
      ...ochtend,
      steps: [
        { ...first, symbol: { kind: 'photo', photoId: 'photo-1' } },
        ...rest,
      ] as Routine['steps'],
    };
    const all = await credits(inTemplate(ochtend, template));
    const some = await credits(inTemplate(mixed, template));
    expect(some.length).toBeGreaterThan(0);
    for (const line of some) expect(all).toContain(line);
  });
});
