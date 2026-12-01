import type { Routine, Step } from '@picto/schema';
import { describe, expect, it, vi } from 'vitest';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, testPhotoPng, type TestLibrary } from '../testing/fixture-library.js';
import { RenderError, UnresolvedStepsError } from './errors.js';
import { buildRenderModel as buildAny, type BuiltModel, type VerticalStripModel } from './model.js';
import type { ModelDeps } from './prepare.js';

/** These tests cover the vertical strip; other templates have their own test files. */
async function buildRenderModel(
  routine: Routine,
  deps: ModelDeps,
): Promise<BuiltModel<VerticalStripModel>> {
  const built = await buildAny(routine, deps);
  if (built.model.template !== 'vertical-strip') throw new Error('not a strip');
  return built as BuiltModel<VerticalStripModel>;
}

async function ochtend(lib: TestLibrary): Promise<Routine> {
  return lib.rebind(await loadExample('nl-BE-ochtend.routine.json'));
}

function withSteps(routine: Routine, count: number): Routine {
  const base = routine.steps;
  const steps = Array.from({ length: count }, (_, i) => {
    const step = base[i % base.length] as Step;
    return { ...step, id: `n${i + 1}` };
  });
  return { ...routine, steps: steps as Routine['steps'] };
}

describe('buildRenderModel refusals', () => {
  it('refuses a routine with unresolved steps before reading any symbol (fr-BE example)', async () => {
    const lib = await loadTestLibrary();
    const routine = await loadExample('fr-BE-apres-ecole.routine.json');
    const get = vi.spyOn(lib.symbols, 'get');
    const attribution = vi.spyOn(lib.symbols, 'attribution');
    const error = await buildRenderModel(
      { ...routine, layout: { ...routine.layout, template: 'vertical-strip' } },
      lib,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UnresolvedStepsError);
    expect((error as UnresolvedStepsError).code).toBe('unresolved-steps');
    expect((error as UnresolvedStepsError).stepIds).toEqual(['s2']);
    expect(get).not.toHaveBeenCalled();
    expect(attribution).not.toHaveBeenCalled();
  });

  it('refuses a template the renderer does not know', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    const layout = { ...routine.layout, template: 'spiral' } as unknown as Routine['layout'];
    await expect(buildAny({ ...routine, layout }, lib)).rejects.toMatchObject({
      code: 'template-not-available',
    });
  });

  it('plans all four MVP templates (PDF-02)', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    for (const template of [
      'vertical-strip',
      'horizontal-row',
      'cut-out-cards',
      'now-next',
    ] as const) {
      const paper = { size: 'A4', orientation: 'landscape' } as const;
      const { model } = await buildAny(
        { ...routine, layout: { ...routine.layout, template, paper } },
        lib,
      );
      expect(model.template).toBe(template);
      expect(model.templateVersion).toBe('1.0.0');
    }
  });

  it('refuses a template version it does not have', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    await expect(
      buildRenderModel(
        { ...routine, layout: { ...routine.layout, templateVersion: '9.0.0' } },
        lib,
      ),
    ).rejects.toMatchObject({ code: 'template-version' });
  });

  it('refuses paper that cannot hold 3 cards', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    await expect(
      buildRenderModel(
        {
          ...routine,
          layout: { ...routine.layout, paper: { size: 'custom', widthMm: 100, heightMm: 100 } },
        },
        lib,
      ),
    ).rejects.toMatchObject({ code: 'paper-too-small' });
  });

  it('refuses paper too narrow for a card with its label', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    const narrow = { size: 'custom' as const, widthMm: 100, heightMm: 297 };
    await expect(
      buildRenderModel({ ...routine, layout: { ...routine.layout, paper: narrow } }, lib),
    ).rejects.toMatchObject({ code: 'paper-too-small' });
  });

  it('refuses text the embedded fonts cannot print, naming code points only', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    const steps = routine.steps.map((s, i) => (i === 1 ? { ...s, label: 'Plassen \u{1F6BD}' } : s));
    const error = await buildRenderModel(
      { ...routine, steps: steps as Routine['steps'] },
      lib,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RenderError);
    expect(error).toMatchObject({ code: 'missing-glyphs', codePoints: ['U+1F6BD'] });
    expect((error as Error).message).not.toContain('Plassen');
  });

  it('refuses a symbol asset whose bytes do not match the record checksum', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    const assets = { ...lib.assets, symbolAsset: async () => new TextEncoder().encode('<svg/>') };
    await expect(buildRenderModel(routine, { ...lib, assets })).rejects.toMatchObject({
      code: 'asset-checksum',
    });
  });
});

describe('buildRenderModel layout', () => {
  it('puts the 7-step nl-BE morning on one A4 page with title and times', async () => {
    const lib = await loadTestLibrary();
    const { model } = await buildRenderModel(await ochtend(lib), lib);
    expect(model.template).toBe('vertical-strip');
    expect(model.templateVersion).toBe('1.0.0');
    expect(model.paper).toEqual({ widthMm: 210, heightMm: 297 });
    expect(model.geometry.marginMm).toBe(10);
    expect(model.pages).toHaveLength(1);
    expect(model.title).toBe('Ochtend');
    expect(model.lang).toBe('nl');
    expect(model.pages[0]?.rows.map((r) => r.time)).toEqual([
      '07:00',
      null,
      null,
      '07:20',
      null,
      null,
      '08:10',
    ]);
    expect(model.columns).toEqual({ time: true, done: true });
    expect(model.cutLines).toBe(true);
  });

  it('splits 12 steps over two A4 pages, 7 and 5', async () => {
    const lib = await loadTestLibrary();
    const { model } = await buildRenderModel(withSteps(await ochtend(lib), 12), lib);
    expect(model.pages.map((p) => p.rows.length)).toEqual([7, 5]);
  });

  it('caps a page at 10 cards', async () => {
    const lib = await loadTestLibrary();
    const routine = withSteps(await ochtend(lib), 12);
    const tall = {
      ...routine,
      layout: {
        ...routine.layout,
        paper: { size: 'custom' as const, widthMm: 210, heightMm: 600 },
      },
    };
    const { model } = await buildRenderModel(tall, lib);
    expect(model.pages.map((p) => p.rows.length)).toEqual([10, 2]);
  });

  it('drops the time column when showTimes is off and labels when showLabels is off', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    const options = { showTimes: false, showLabels: false, doneBox: false, cutLines: false };
    const { model } = await buildRenderModel(
      { ...routine, layout: { ...routine.layout, options } },
      lib,
    );
    expect(model.columns).toEqual({ time: false, done: false });
    expect(model.cutLines).toBe(false);
    expect(model.pages[0]?.rows.every((r) => r.label === null && r.time === null)).toBe(true);
  });

  it('lets a step override the done box', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    const steps = routine.steps.map((s, i) => (i === 2 ? { ...s, doneBox: false } : s));
    const { model } = await buildRenderModel({ ...routine, steps: steps as Routine['steps'] }, lib);
    expect(model.pages[0]?.rows.map((r) => r.doneBox)).toEqual([
      true,
      true,
      false,
      true,
      true,
      true,
      true,
    ]);
  });

  it('formats times in 12-hour style for a 12-hour locale', async () => {
    const lib = await loadTestLibrary();
    const routine = { ...(await ochtend(lib)), locale: 'en-US' };
    const { model } = await buildRenderModel(routine, lib);
    expect(model.pages[0]?.rows[0]?.time).toMatch(/^7:00\s?AM$/u);
  });

  it('turns tabs and line breaks in title and labels into spaces', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    const steps = routine.steps.map((s, i) => (i === 0 ? { ...s, label: 'Jas\taan\nnu' } : s));
    const { model } = await buildRenderModel(
      { ...routine, title: 'Och\ttend', steps: steps as Routine['steps'] },
      lib,
    );
    expect(model.title).toBe('Och tend');
    expect(model.pages[0]?.rows[0]?.label).toBe('Jas aan nu');
  });

  it('turns line and paragraph separators, NEL and other control characters into spaces', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    // Line separator U+2028 and paragraph separator U+2029, built from code points.
    const [ls, ps] = [String.fromCodePoint(0x2028), String.fromCodePoint(0x2029)];
    const label = `a${ls}b${ps}c\u0085d\u0000e\u001Bf\u007Fg\u009Fh`;
    const steps = routine.steps.map((s, i) => (i === 0 ? { ...s, label } : s));
    const { model } = await buildRenderModel(
      { ...routine, title: `Och${ls}tend\u0007`, steps: steps as Routine['steps'] },
      lib,
    );
    expect(model.title).toBe('Och tend ');
    expect(model.pages[0]?.rows[0]?.label).toBe('a b c d e f g h');
  });

  it('normalises title and labels to NFC', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    const decomposed = 'Ontbijt café';
    const steps = routine.steps.map((s, i) => (i === 0 ? { ...s, label: decomposed } : s));
    const { model } = await buildRenderModel({ ...routine, steps: steps as Routine['steps'] }, lib);
    expect(model.pages[0]?.rows[0]?.label).toBe('Ontbijt café');
  });

  it('takes the PDF date from updatedAt in UTC, never the clock', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    const { model, creationTimestamp } = await buildRenderModel(routine, lib);
    expect(model.date).toEqual({ year: 2026, month: 10, day: 30, hour: 6, minute: 47, second: 12 });
    expect(creationTimestamp).toBe(Date.parse('2026-10-30T06:47:12Z') / 1000);
    const undated: Routine = { ...routine };
    delete undated.updatedAt;
    delete undated.createdAt;
    const fallback = await buildRenderModel(undated, lib);
    expect(fallback.model.date).toEqual({
      year: 2026,
      month: 1,
      day: 1,
      hour: 0,
      minute: 0,
      second: 0,
    });
  });
});

describe('buildRenderModel footer (PDF-03)', () => {
  it('gives every page the credit lines of the symbols on that page, plus the app line', async () => {
    const lib = await loadTestLibrary();
    const { model } = await buildRenderModel(withSteps(await ochtend(lib), 12), lib);
    for (const page of model.pages) {
      expect(page.credits).toEqual([
        'Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)',
      ]);
    }
    expect(model.appLine).toBe('Gemaakt met picto-routines');
  });

  it('asks the library for the refs of each page only', async () => {
    const lib = await loadTestLibrary();
    const attribution = vi.spyOn(lib.symbols, 'attribution');
    const routine = withSteps(await ochtend(lib), 12);
    await buildRenderModel(routine, lib);
    const pageCalls = attribution.mock.calls.map(([refs]) => refs.length);
    expect(pageCalls).toContain(7);
    expect(pageCalls).toContain(5);
  });

  it('prints one line per distinct credit when two sets share a page', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    const ref = lib.symbolFor('daily.get-up');
    const record = await lib.symbols.get(ref);
    await lib.repo.insertSet({
      info: {
        setId: 'second-test-set',
        setVersion: '1',
        name: 'Second test set',
        licence: { ...record.licence, attribution: 'Second test credit', spdxOrName: 'CC0-1.0' },
      },
      sourceChecksum: 'x',
      importedAt: new Date(0),
      records: [
        {
          ...record,
          setId: 'second-test-set',
          setVersion: '1',
          licence: { ...record.licence, attribution: 'Second test credit' },
        },
      ],
      mappings: [],
    });
    const steps = routine.steps.map((s, i) =>
      i === 0
        ? {
            ...s,
            symbol: {
              kind: 'set' as const,
              setId: 'second-test-set',
              setVersion: '1',
              symbolId: ref.symbolId,
            },
          }
        : s,
    );
    const { model } = await buildRenderModel({ ...routine, steps: steps as Routine['steps'] }, lib);
    expect(model.pages[0]?.credits).toEqual([
      'Second test credit (CC0-1.0)',
      'Placeholder symbols generated for development (CC0 1.0) (CC0-1.0)',
    ]);
  });

  it('sizes the footer band for credit lines that wrap', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    const short = await buildRenderModel(routine, lib);
    expect(short.model.footerMm).toBe(5);
    const ref = lib.symbolFor('daily.get-up');
    const record = await lib.symbols.get(ref);
    const licence = {
      ...record.licence,
      attribution:
        'Pictograms by an example publisher, used under licence; see the set website for terms of use',
    };
    await lib.repo.insertSet({
      info: { setId: 'wrap-test-set', setVersion: '1', name: 'Wrap', licence },
      sourceChecksum: 'x',
      importedAt: new Date(0),
      records: [{ ...record, setId: 'wrap-test-set', setVersion: '1', licence }],
      mappings: [],
    });
    const steps = routine.steps.map((s, i) =>
      i === 0
        ? {
            ...s,
            symbol: {
              kind: 'set' as const,
              setId: 'wrap-test-set',
              setVersion: '1',
              symbolId: ref.symbolId,
            },
          }
        : s,
    );
    const a5 = { size: 'A5' as const, orientation: 'portrait' as const };
    const { model } = await buildRenderModel(
      { ...routine, steps: steps as Routine['steps'], layout: { ...routine.layout, paper: a5 } },
      lib,
    );
    // Two credits; the long one wraps on A5 (128 mm minus the app line), so 3 lines or more.
    expect(model.footerMm).toBeGreaterThanOrEqual(2 + 3 * 3);
  });

  it('prints no credit line for a page with photos only, and serves the photo as a file', async () => {
    const lib = await loadTestLibrary();
    const routine = await ochtend(lib);
    lib.photos.set('p1', testPhotoPng(1));
    const steps = routine.steps
      .slice(0, 3)
      .map((s) => ({ ...s, symbol: { kind: 'photo' as const, photoId: 'p1' } }));
    const { model, files } = await buildRenderModel(
      { ...routine, steps: steps as Routine['steps'] },
      lib,
    );
    expect(model.pages[0]?.credits).toEqual([]);
    const image = model.pages[0]?.rows[0]?.image ?? '';
    expect(image).toMatch(/^\/assets\/[0-9a-f]{64}\.png$/u);
    expect(files.get(image)).toEqual(testPhotoPng(1));
    expect(files.size).toBe(1);
  });
});
