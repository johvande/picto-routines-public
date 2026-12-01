import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SymbolRef } from '@picto/schema';
import { beforeAll, describe, expect, it } from 'vitest';
import { MemoryAssetStore } from './assets.js';
import { importBundle } from './import.js';
import { SymbolNotFoundError, createSymbolLibrary } from './library.js';
import { MemorySymbolRepository } from './repository.js';
import type { SymbolBundle, SymbolLibrary, SymbolLicence } from './types.js';

const ref = { setId: 'lib-set', setVersion: '2', symbolId: 'jas' };
let library: SymbolLibrary;

function testSet(
  setId: string,
  setVersion: string,
  licence: SymbolLicence,
  symbolIds: string[],
): SymbolBundle {
  return {
    set: { setId, setVersion, name: `${setId} test set`, licence },
    symbols: symbolIds.map((symbolId) => ({
      symbolId,
      asset: { format: 'svg', bytes: new TextEncoder().encode(`<svg id="${symbolId}"/>`) },
      keywords: { 'nl-BE': ['jas aan'] },
      tags: { colour: 'colour' },
    })),
  };
}

beforeAll(async () => {
  const repo = new MemorySymbolRepository();
  await repo.upsertConcepts([
    {
      id: 'dressing.coat-on',
      category: 'dressing',
      partOfDay: [],
      deprecated: false,
      labels: { 'nl-BE': { label: 'Jas aan', synonyms: [], reviewStatus: 'draft' } },
    },
  ]);
  const deps = {
    repo,
    assets: new MemoryAssetStore(),
    reportDir: await mkdtemp(join(tmpdir(), 'lib-')),
  };
  const cc0 = { spdxOrName: 'CC0-1.0', attribution: 'Test', commercialUseCleared: false };
  await importBundle(testSet('lib-set', '2', cc0, ['jas', 'muts']), deps);
  const other = {
    spdxOrName: 'CC-BY-4.0',
    attribution: 'Other credit',
    sourceUrl: 'https://example.org/other',
    commercialUseCleared: true,
  };
  await importBundle(testSet('lib-other', '1', other, ['jas']), deps);
  // Same credit text and licence as lib-set, but another set: it keeps its own line.
  await importBundle(testSet('lib-same', '1', cc0, ['jas']), deps);
  library = createSymbolLibrary(repo);
});

describe('SymbolLibrary', () => {
  it('returns the stored record for a ref, also when given a full SymbolRef', async () => {
    expect((await library.get(ref)).conceptIds).toEqual(['dressing.coat-on']);
    const full: Extract<SymbolRef, { kind: 'set' }> = { kind: 'set', ...ref };
    expect((await library.get(full)).symbolId).toBe('jas');
  });

  it('throws SymbolNotFoundError for an unknown ref', async () => {
    await expect(library.get({ ...ref, symbolId: 'nope' })).rejects.toThrow(SymbolNotFoundError);
    await expect(library.get({ ...ref, setVersion: '1' })).rejects.toThrow(SymbolNotFoundError);
  });

  it('lists the concepts a symbol is mapped to', async () => {
    expect(await library.conceptsFor(ref)).toEqual(['dressing.coat-on']);
  });

  it('lists the symbols of a set version that map to a concept (set swap, PIC-03)', async () => {
    const set = { setId: 'lib-set', setVersion: '2' };
    expect(await library.symbolsFor('dressing.coat-on', set)).toEqual(['jas', 'muts']);
    expect(await library.symbolsFor('dressing.coat-on', { ...set, setId: 'lib-other' })).toEqual(
      [],
    );
    expect(
      await library.symbolsFor('dressing.coat-on', { setId: 'lib-other', setVersion: '1' }),
    ).toEqual(['jas']);
    expect(await library.symbolsFor('meal.breakfast', set)).toEqual([]);
  });
});

describe('SymbolLibrary.attribution', () => {
  const other = { setId: 'lib-other', setVersion: '1', symbolId: 'jas' };
  const same = { setId: 'lib-same', setVersion: '1', symbolId: 'jas' };
  const muts = { ...ref, symbolId: 'muts' };
  const testLine = { setId: 'lib-set', setVersion: '2', text: 'Test', licence: 'CC0-1.0' };

  it('returns one line for several symbols and duplicate refs of one set', async () => {
    expect(await library.attribution([ref, muts, ref])).toEqual([testLine]);
  });

  it('returns one line per distinct credit, in first-appearance order', async () => {
    expect(await library.attribution([other, ref, same, muts, other])).toEqual([
      {
        setId: 'lib-other',
        setVersion: '1',
        text: 'Other credit',
        licence: 'CC-BY-4.0',
        sourceUrl: 'https://example.org/other',
      },
      testLine,
      { ...testLine, setId: 'lib-same', setVersion: '1' },
    ]);
  });

  it('accepts full SymbolRefs', async () => {
    const full: Extract<SymbolRef, { kind: 'set' }> = { kind: 'set', ...ref };
    expect(await library.attribution([full])).toEqual([testLine]);
  });

  it('returns no lines for no refs', async () => {
    expect(await library.attribution([])).toEqual([]);
  });

  it('throws SymbolNotFoundError for an unknown ref', async () => {
    await expect(library.attribution([ref, { ...ref, symbolId: 'nope' }])).rejects.toThrow(
      SymbolNotFoundError,
    );
  });
});
