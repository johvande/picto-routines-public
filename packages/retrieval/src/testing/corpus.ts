import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MemoryAssetStore,
  MemorySymbolRepository,
  importBundle,
  loadSymbolSetConfig,
  profileFor,
  readMvpConcepts,
  type BundleSymbol,
  type ConceptListEntry,
  type ImportDeps,
  type SymbolRepository,
} from '@picto/symbols';
import { adapterFor } from '@picto/symbols/adapters';

// Test corpora for retrieval: the set the test profile enables (the S-05 placeholder set)
// and small hand-made sets, imported into the in-memory repository (or a given one).

export interface TestCorpus {
  repo: SymbolRepository;
  set: { setId: string; setVersion: string };
}

async function memoryDeps(
  repo: SymbolRepository = new MemorySymbolRepository(),
): Promise<ImportDeps> {
  return {
    repo,
    assets: new MemoryAssetStore(),
    reportDir: await mkdtemp(join(tmpdir(), 'picto-retrieval-')),
    now: () => new Date('2026-10-31T00:00:00Z'),
  };
}

/** The set enabled in a profile of config/symbol-sets.json, with the MVP concepts. */
export async function profileCorpus(profile = 'test'): Promise<TestCorpus> {
  const [set] = profileFor(await loadSymbolSetConfig(), profile).enabledSets;
  if (!set) throw new Error(`profile ${profile} enables no symbol set`);
  const deps = await memoryDeps();
  await deps.repo.upsertConcepts(await readMvpConcepts());
  await adapterFor(set.setId, deps).import({}, set.setVersion);
  return { repo: deps.repo, set: { setId: set.setId, setVersion: set.setVersion } };
}

export const concept = (id: string, labels: ConceptListEntry['labels']): ConceptListEntry => ({
  id,
  category: id.split('.')[0] ?? id,
  partOfDay: [],
  deprecated: false,
  labels,
});

export const label = (text: string, synonyms: string[] = []) => ({
  label: text,
  synonyms,
  reviewStatus: 'draft' as const,
});

export const symbol = (
  symbolId: string,
  conceptIds: string[],
  keywords: Record<string, string[]> = {},
): BundleSymbol => ({
  symbolId,
  asset: { format: 'svg', bytes: new TextEncoder().encode(`<svg id="${symbolId}"/>`) },
  conceptIds,
  keywords,
  tags: { colour: 'colour' },
});

/** A hand-made set `test-set` 1.0.0 from concepts and symbols. */
export async function smallCorpus(
  concepts: ConceptListEntry[],
  symbols: BundleSymbol[],
  repo?: SymbolRepository,
): Promise<TestCorpus> {
  const deps = await memoryDeps(repo);
  await deps.repo.upsertConcepts(concepts);
  const set = { setId: 'test-set', setVersion: '1.0.0' };
  await importBundle(
    {
      set: {
        ...set,
        name: 'Test',
        licence: {
          spdxOrName: 'CC0-1.0',
          attribution: 'Test symbols',
          commercialUseCleared: false,
        },
      },
      symbols,
    },
    deps,
  );
  return { repo: deps.repo, set };
}

/** Five Dutch concepts with one symbol each. */
export function dutchCorpus(repo?: SymbolRepository): Promise<TestCorpus> {
  return smallCorpus(
    [
      concept('hygiene.brush-teeth', { 'nl-BE': label('Tanden poetsen', ['tandenpoetsen']) }),
      concept('hygiene.wash-hands', { 'nl-BE': label('Handen wassen') }),
      concept('dressing.coat-on', { 'nl-BE': label('Jas aan', ['jas aandoen']) }),
      concept('meal.breakfast', { 'nl-BE': label('Ontbijt', ['ontbijten']) }),
      concept('travel.cycle', { 'nl-BE': label('Fietsen', ['met de fiets']) }),
    ],
    [
      symbol('teeth', ['hygiene.brush-teeth'], { 'nl-BE': ['Tanden poetsen'] }),
      symbol('hands', ['hygiene.wash-hands'], { 'nl-BE': ['Handen wassen'] }),
      symbol('coat', ['dressing.coat-on'], { 'nl-BE': ['winterjas'] }),
      symbol('breakfast', ['meal.breakfast'], { 'nl-BE': ['Ontbijt'] }),
      symbol('bike', ['travel.cycle'], { 'nl-BE': ['Fietsen'] }),
    ],
    repo,
  );
}
