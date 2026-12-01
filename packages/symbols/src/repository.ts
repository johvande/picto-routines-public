import type { ConceptId, SymbolMetadataRecord } from '@picto/schema';
import type { ConceptListEntry } from './concepts.js';
import type { ConceptMapping, SetSymbolRef, SymbolSetInfo } from './types.js';

// Storage of the symbols module. PgSymbolRepository is the real one; the in-memory
// fake below keeps unit tests free of a database.

export interface WriteCounts {
  inserted: number;
  updated: number;
  unchanged: number;
}

export interface StoredSet {
  info: SymbolSetInfo;
  sourceChecksum: string;
  importedAt: Date;
  symbolCount: number;
}

export interface NewSet {
  info: SymbolSetInfo;
  sourceChecksum: string;
  importedAt: Date;
  records: SymbolMetadataRecord[];
  mappings: ConceptMapping[];
}

export class SetExistsError extends Error {
  override name = 'SetExistsError';
  constructor(setId: string, setVersion: string) {
    super(`Symbol set ${setId} ${setVersion} is already imported`);
  }
}

export interface SymbolRepository {
  /** Inserts or updates concepts and labels. Rows whose data is unchanged are not written. */
  upsertConcepts(
    entries: ConceptListEntry[],
  ): Promise<{ concepts: WriteCounts; labels: WriteCounts }>;
  /** All concepts with labels, sorted by concept ID. */
  listConcepts(): Promise<ConceptListEntry[]>;
  findSet(setId: string, setVersion: string): Promise<StoredSet | undefined>;
  /** Writes the set row, records and mappings atomically. Throws SetExistsError if present. */
  insertSet(set: NewSet): Promise<void>;
  getSymbol(ref: SetSymbolRef): Promise<SymbolMetadataRecord | undefined>;
  /** Mapped concepts, highest confidence first, then by concept ID. */
  conceptsFor(ref: SetSymbolRef): Promise<ConceptId[]>;
  /** Stored records of one set version, by symbol ID. */
  listSymbols(setId: string, setVersion: string): Promise<SymbolMetadataRecord[]>;
  /** Stored mappings of one set version, by symbol ID, then concept ID. */
  listMappings(setId: string, setVersion: string): Promise<ConceptMapping[]>;
  /** Symbol IDs of one set version mapped to the concept, by symbol ID (set swap, PIC-03). */
  symbolsForConcept(setId: string, setVersion: string, conceptId: ConceptId): Promise<string[]>;
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const setKey = (setId: string, setVersion: string) => JSON.stringify([setId, setVersion]);
export const symbolKey = (ref: SetSymbolRef) =>
  JSON.stringify([ref.setId, ref.setVersion, ref.symbolId]);

export function compareMappings(a: ConceptMapping, b: ConceptMapping): number {
  if (a.confidence !== b.confidence) return b.confidence - a.confidence;
  return a.conceptId < b.conceptId ? -1 : a.conceptId > b.conceptId ? 1 : 0;
}

const conceptRow = (c: ConceptListEntry) =>
  JSON.stringify([c.category, c.partOfDay, c.deprecated, c.replacedBy ?? null]);
const labelRow = (l: ConceptListEntry['labels'][string]) =>
  JSON.stringify([l.label, l.synonyms, l.reviewStatus]);

export class MemorySymbolRepository implements SymbolRepository {
  private readonly concepts = new Map<ConceptId, ConceptListEntry>();
  private readonly sets = new Map<string, StoredSet>();
  private readonly records = new Map<string, SymbolMetadataRecord>();
  private readonly mappings = new Map<string, ConceptMapping[]>();

  async upsertConcepts(entries: ConceptListEntry[]) {
    const concepts: WriteCounts = { inserted: 0, updated: 0, unchanged: 0 };
    const labels: WriteCounts = { inserted: 0, updated: 0, unchanged: 0 };
    for (const entry of entries) {
      const prev = this.concepts.get(entry.id);
      const { labels: newLabels, ...row } = entry;
      if (!prev) concepts.inserted += 1;
      else if (conceptRow(prev) === conceptRow(entry)) concepts.unchanged += 1;
      else concepts.updated += 1;
      const merged = { ...(prev?.labels ?? {}) };
      for (const [locale, label] of Object.entries(newLabels)) {
        const old = prev?.labels[locale];
        if (!old) labels.inserted += 1;
        else if (labelRow(old) === labelRow(label)) labels.unchanged += 1;
        else labels.updated += 1;
        merged[locale] = label;
      }
      this.concepts.set(entry.id, structuredClone({ ...row, labels: merged }));
    }
    return { concepts, labels };
  }

  async listConcepts() {
    return [...this.concepts.values()]
      .map((c) => structuredClone(c))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  async findSet(setId: string, setVersion: string) {
    const set = this.sets.get(setKey(setId, setVersion));
    return set ? structuredClone(set) : undefined;
  }

  async insertSet(set: NewSet) {
    const key = setKey(set.info.setId, set.info.setVersion);
    if (this.sets.has(key)) throw new SetExistsError(set.info.setId, set.info.setVersion);
    this.sets.set(key, {
      info: structuredClone(set.info),
      sourceChecksum: set.sourceChecksum,
      importedAt: new Date(set.importedAt),
      symbolCount: set.records.length,
    });
    for (const record of set.records) this.records.set(symbolKey(record), structuredClone(record));
    for (const m of set.mappings) {
      const k = symbolKey({ ...set.info, symbolId: m.symbolId });
      this.mappings.set(k, [...(this.mappings.get(k) ?? []), { ...m }]);
    }
  }

  async getSymbol(ref: SetSymbolRef) {
    const record = this.records.get(symbolKey(ref));
    return record ? structuredClone(record) : undefined;
  }

  async conceptsFor(ref: SetSymbolRef) {
    return [...(this.mappings.get(symbolKey(ref)) ?? [])]
      .sort(compareMappings)
      .map((m) => m.conceptId);
  }

  async listSymbols(setId: string, setVersion: string) {
    return [...this.records.values()]
      .filter((r) => r.setId === setId && r.setVersion === setVersion)
      .sort((a, b) => byCodeUnit(a.symbolId, b.symbolId))
      .map((r) => structuredClone(r));
  }

  async listMappings(setId: string, setVersion: string) {
    const prefix = setKey(setId, setVersion).slice(0, -1);
    return [...this.mappings.entries()]
      .filter(([key]) => key.startsWith(`${prefix},`))
      .flatMap(([, list]) => list.map((m) => ({ ...m })))
      .sort((a, b) => byCodeUnit(a.symbolId, b.symbolId) || byCodeUnit(a.conceptId, b.conceptId));
  }

  async symbolsForConcept(setId: string, setVersion: string, conceptId: ConceptId) {
    const ids = (await this.listMappings(setId, setVersion))
      .filter((m) => m.conceptId === conceptId)
      .map((m) => m.symbolId);
    return [...new Set(ids)];
  }
}
