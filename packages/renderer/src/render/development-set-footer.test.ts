// S-06: the set the `development` profile enables prints its own credit line on every PDF
// page (PDF-03, S16-6). Set-neutral: the set and its licence come from the profile and the
// adapter registry. CI has no licensed bundle, so the record uses the placeholder picture
// replaced by a generated PNG, under the development set's ID and licence.
import type { Routine, Step, SymbolMetadataRecord } from '@picto/schema';
import {
  MemoryAssetStore,
  MemorySymbolRepository,
  loadSymbolSetConfig,
  profileFor,
  sha256Hex,
} from '@picto/symbols';
import { adapterFor } from '@picto/symbols/adapters';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, testPhotoPng, type TestLibrary } from '../testing/fixture-library.js';
import { inspectPdf } from '../testing/pdf.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { createRenderer } from './renderer.js';

let lib: TestLibrary;
let engine: TypstEngine;

beforeAll(async () => {
  lib = await loadTestLibrary();
  engine = await createTypstEngine();
});
afterAll(() => engine.close());

describe('credit line of the development set (PDF-03)', () => {
  it('is printed as "<attribution> (<licence>)" on every page of a two-page strip', async () => {
    const config = await loadSymbolSetConfig();
    const [set] = profileFor(config, 'development').enabledSets;
    if (!set) throw new Error('development profile enables no set');
    const deps = {
      repo: new MemorySymbolRepository(),
      assets: new MemoryAssetStore(),
      reportDir: '/tmp',
    };
    const base = await lib.symbols.get(lib.symbolFor('daily.get-up'));
    // A set whose bundle is in the repo reads its licence from the bundle (the test library).
    const licence = adapterFor(set.setId, deps).licence ?? base.licence;
    const png = testPhotoPng(3);
    const path = `symbols/${set.setId}/${set.setVersion}/dev-test.png`;
    const record: SymbolMetadataRecord = {
      ...base,
      ...set,
      symbolId: 'dev-test',
      licence,
      asset: { path, format: 'png', sha256: sha256Hex(png) },
      tags: { ...base.tags, colour: 'bw' },
    };
    await lib.repo.insertSet({
      info: { ...set, name: 'Development set', licence },
      sourceChecksum: 'x',
      importedAt: new Date(0),
      records: [record],
      mappings: [],
    });
    const assets = {
      ...lib.assets,
      symbolAsset: async (p: string) => (p === path ? png : lib.assets.symbolAsset(p)),
    };

    const example = await loadExample('nl-BE-ochtend.routine.json');
    const steps = Array.from({ length: 12 }, (_, i) => {
      const step = example.steps[i % example.steps.length] as Step;
      return { ...step, id: `d${i + 1}`, symbol: { kind: 'set', ...set, symbolId: 'dev-test' } };
    });
    const routine = { ...example, steps } as Routine;

    const result = await createRenderer({ ...lib, assets, engine }).render(routine);
    const pdf = await inspectPdf(result.pdf);
    expect(pdf.pages).toBe(2);
    for (const text of pdf.pageTexts) {
      expect(text).toContain(`${licence.attribution} (${licence.spdxOrName})`);
    }
  });
});
