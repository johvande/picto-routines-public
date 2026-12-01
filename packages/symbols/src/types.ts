import type { ConceptId, PartOfDay, SymbolMetadataRecord, SymbolRef } from '@picto/schema';

// Contracts of the symbols module (docs/architecture.md section 2, PIC-02, PIC-03).
// Nothing here names a specific set: set-specific code lives in adapters/<setId>/.

/** Points at one symbol in one imported set version. A full `SymbolRef` of kind `set` fits. */
export type SetSymbolRef = Pick<
  Extract<SymbolRef, { kind: 'set' }>,
  'setId' | 'setVersion' | 'symbolId'
>;

export type SymbolLicence = SymbolMetadataRecord['licence'];

/** One imported version of one set: the `symbol_sets` row. */
export interface SymbolSetInfo {
  setId: string;
  setVersion: string;
  name: string;
  licence: SymbolLicence;
}

/** One symbol as an adapter reads it from its bundle, before mapping and validation. */
export interface BundleSymbol {
  symbolId: string;
  asset: { format: 'svg' | 'png'; bytes: Uint8Array };
  /** Concepts the adapter knows for certain. Without them, the importer maps by keyword. */
  conceptIds?: ConceptId[];
  /** True when a human checked the adapter's conceptIds (or they are generated from the list). */
  mappingReviewed?: boolean;
  keywords: Record<string, string[]>;
  tags: {
    /** Defaults to the category of the first mapped concept. */
    category?: string;
    partOfDay?: PartOfDay[];
    colour: 'colour' | 'bw' | 'both';
  };
}

/** What an adapter hands to the shared import pipeline. */
export interface SymbolBundle {
  set: SymbolSetInfo;
  symbols: BundleSymbol[];
}

/** Where an adapter reads its bundle. A human downloads it first; nothing is fetched (PIC-02). */
export interface ImportSource {
  /** Local directory of the bundle. Adapters may have a default (for example a bundle in the repo). */
  path?: string;
}

export interface ConceptMapping {
  symbolId: string;
  conceptId: ConceptId;
  method: 'adapter' | 'keyword';
  /** 0 to 1. */
  confidence: number;
  reviewed: boolean;
}

/**
 * Written to `imports/<setId>-<setVersion>-report.json`. Everything except `run` is a pure
 * function of the bundle, the concept list and the first import date, so a rerun writes the
 * same file. Contains IDs and counts only, no user data.
 */
export interface ImportReport {
  setId: string;
  setVersion: string;
  sourceChecksum: string;
  importedAt: string;
  counts: {
    symbols: number;
    stored: number;
    unmapped: number;
    mappings: number;
    reviewedMappings: number;
  };
  /** Symbols with no concept: reported, not stored (a record needs at least one concept). */
  unmappedSymbols: string[];
  /**
   * Stored symbols whose mapping would differ under the current concept list (for example
   * after a new synonym). Stored mappings stay as imported; re-import under a new version.
   */
  mappingsOutOfDate: string[];
  /** Per locale with concept labels: concepts that have no symbol with keywords in that locale. */
  conceptsWithoutSymbols: Record<string, ConceptId[]>;
  licence: SymbolLicence;
  embeddings: { computed: number; pending: number };
  /** What this run did. Not written to the report file. */
  run: {
    outcome: 'imported' | 'unchanged';
    assetsWritten: number;
    assetsUnchanged: number;
  };
}

/** One adapter per symbol set (PIC-02, PIC-10). */
export interface SymbolSetAdapter {
  setId: string;
  /** The set's licence when the adapter fixes it in code instead of reading it from the bundle. */
  licence?: SymbolLicence;
  /** Reads the bundle, writes assets and symbol records, and writes the import report. */
  import(source: ImportSource, version: string): Promise<ImportReport>;
}

export interface AttributionLine {
  setId: string;
  setVersion: string;
  text: string;
  licence: string;
  sourceUrl?: string;
}

/** Read side of the symbols module, used by retrieval and the renderer. */
export interface SymbolLibrary {
  /** Throws SymbolNotFoundError when the ref is unknown. */
  get(ref: SetSymbolRef): Promise<SymbolMetadataRecord>;
  conceptsFor(ref: SetSymbolRef): Promise<ConceptId[]>;
  /** Symbol IDs of the set version mapped to the concept, by symbol ID (set swap, PIC-03). */
  symbolsFor(conceptId: ConceptId, set: { setId: string; setVersion: string }): Promise<string[]>;
  attribution(refs: SetSymbolRef[]): Promise<AttributionLine[]>;
}
