// Symbol sets for the symbol memory tests (S-10): the set the test profile enables, imported
// as several versions, plus other sets for set swaps (PIC-03, ADR-0026, ADR-0029).
import { createSymbolLibrary, type SymbolLibrary } from '@picto/symbols';
import { profileCorpus, type TestCorpus } from './corpus.js';

export interface MemorySets {
  corpus: TestCorpus;
  /** v1: the concept has two symbols, `kept` and `dropped`. */
  v1: { setId: string; setVersion: string };
  /** v2: same set, `dropped` is gone. */
  v2: { setId: string; setVersion: string };
  /** v3: same set, `kept` is still there but no longer maps to the concept. */
  v3: { setId: string; setVersion: string };
  /** Another set where exactly one symbol, `single`, maps to the concept. */
  swapSingle: { setId: string; setVersion: string };
  /** Another set where two symbols map to the concept. */
  swapSeveral: { setId: string; setVersion: string };
  /** Another set where no symbol maps to the concept. */
  swapNone: { setId: string; setVersion: string };
  library: SymbolLibrary;
  concept: string;
  kept: string;
  dropped: string;
  /** A symbol of v1 that does not map to `concept`. */
  unrelated: string;
  /** The one symbol of `swapSingle` mapped to `concept`. */
  single: string;
}

/**
 * v1 is the imported test set with one extra symbol mapped to the first concept; v2 drops
 * that symbol; v3 removes the mapping of the kept symbol. The swap sets are copies under
 * other set IDs, with their own symbol IDs, so a swap can never answer with an ID of set A.
 */
export async function memorySets(): Promise<MemorySets> {
  const corpus = await profileCorpus();
  const { repo, set } = corpus;
  const records = await repo.listSymbols(set.setId, set.setVersion);
  const mappings = await repo.listMappings(set.setId, set.setVersion);
  const [first, second] = mappings;
  if (!first || !second) throw new Error('test set needs two mappings');
  const concept = first.conceptId;
  const kept = first.symbolId;
  const unrelated = second.symbolId;
  if (mappings.filter((m) => m.conceptId === concept).length !== 1) {
    throw new Error('the first concept needs exactly one symbol in the test set');
  }
  const stored = await repo.findSet(set.setId, set.setVersion);
  if (!stored) throw new Error('test set not stored');
  const keptRecord = records.find((r) => r.symbolId === kept);
  if (!keptRecord) throw new Error('kept symbol has no record');

  // New versions and sets, so the import of the test profile stays untouched.
  const v1 = { setId: set.setId, setVersion: '90.0.0' };
  const v2 = { setId: set.setId, setVersion: '90.1.0' };
  const v3 = { setId: set.setId, setVersion: '90.2.0' };
  const swapSingle = { setId: `${set.setId}-swap-single`, setVersion: '1.0.0' };
  const swapSeveral = { setId: `${set.setId}-swap-several`, setVersion: '1.0.0' };
  const swapNone = { setId: `${set.setId}-swap-none`, setVersion: '1.0.0' };
  const dropped = `${kept}-alt`;
  const withDropped = {
    records: [...records, { ...keptRecord, symbolId: dropped }],
    mappings: [...mappings, { ...first, symbolId: dropped }],
  };
  const renamed = (list: typeof withDropped) => ({
    records: list.records.map((r) => ({ ...r, symbolId: `b-${r.symbolId}` })),
    mappings: list.mappings.map((m) => ({ ...m, symbolId: `b-${m.symbolId}` })),
  });
  const notForConcept = (m: { conceptId: string }) => m.conceptId !== concept;
  const versions = [
    [v1, withDropped],
    [v2, { records, mappings }],
    [v3, { records, mappings: mappings.filter((m) => m !== first) }],
    [swapSingle, renamed({ records, mappings })],
    [swapSeveral, renamed(withDropped)],
    [swapNone, renamed({ records, mappings: mappings.filter(notForConcept) })],
  ] as const;
  for (const [target, content] of versions) {
    await repo.insertSet({
      info: { ...stored.info, ...target },
      sourceChecksum: `${stored.sourceChecksum}-${target.setId}-${target.setVersion}`,
      importedAt: stored.importedAt,
      records: content.records.map((r) => ({ ...r, ...target })),
      mappings: content.mappings.map((m) => ({ ...m })),
    });
  }
  return {
    corpus,
    v1,
    v2,
    v3,
    swapSingle,
    swapSeveral,
    swapNone,
    library: createSymbolLibrary(repo),
    concept,
    kept,
    dropped,
    unrelated,
    single: `b-${kept}`,
  };
}
