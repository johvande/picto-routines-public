import { symbolKey, type SymbolRepository } from './repository.js';
import type { AttributionLine, SetSymbolRef, SymbolLibrary } from './types.js';

export class SymbolNotFoundError extends Error {
  override name = 'SymbolNotFoundError';
  constructor(ref: SetSymbolRef) {
    super(`Symbol ${ref.symbolId} not found in ${ref.setId} ${ref.setVersion}`);
  }
}

/** Only the IDs of a ref, so a full SymbolRef (with `kind`) is accepted as well. */
const idsOf = (ref: SetSymbolRef): SetSymbolRef => ({
  setId: ref.setId,
  setVersion: ref.setVersion,
  symbolId: ref.symbolId,
});

export function createSymbolLibrary(repo: SymbolRepository): SymbolLibrary {
  return {
    async get(ref) {
      const record = await repo.getSymbol(idsOf(ref));
      if (!record) throw new SymbolNotFoundError(ref);
      return record;
    },
    conceptsFor(ref) {
      return repo.conceptsFor(idsOf(ref));
    },
    symbolsFor(conceptId, set) {
      return repo.symbolsForConcept(set.setId, set.setVersion, conceptId);
    },
    // Credit lines for one page of symbols (PIC-07, PDF-03), from each record's own licence.
    // One line per distinct credit, in the order the refs first use it.
    async attribution(refs) {
      const lines = new Map<string, AttributionLine>();
      const seen = new Set<string>();
      for (const ref of refs) {
        const key = symbolKey(ref);
        if (seen.has(key)) continue;
        seen.add(key);
        const record = await repo.getSymbol(idsOf(ref));
        if (!record) throw new SymbolNotFoundError(ref);
        const { spdxOrName, attribution, sourceUrl } = record.licence;
        const line: AttributionLine = {
          setId: record.setId,
          setVersion: record.setVersion,
          text: attribution,
          licence: spdxOrName,
          ...(sourceUrl === undefined ? {} : { sourceUrl }),
        };
        const lineKey = JSON.stringify([
          line.setId,
          line.setVersion,
          line.text,
          line.licence,
          line.sourceUrl ?? null,
        ]);
        if (!lines.has(lineKey)) lines.set(lineKey, line);
      }
      return [...lines.values()];
    },
  };
}
