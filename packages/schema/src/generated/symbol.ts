// Generated from packages/schema/symbol.schema.json by src/codegen.ts. Do not edit by hand.
// Regenerate with: pnpm --filter @picto/schema generate

/**
 * One symbol inside one imported symbol set version, as written by a symbol-set adapter import (PIC-02, PIC-03, PIC-07). Stored in PostgreSQL; the asset file lives in the public symbol bucket (BE-05).
 */
export interface SymbolMetadataRecord {
  schemaVersion: '1.0.0';
  setId: string;
  setVersion: string;
  symbolId: string;
  asset: {
    path: string;
    format: 'svg' | 'png';
    sha256: string;
    bwVariantPath?: string;
  };
  licence: {
    /**
     * For example CC-BY-NC-2.0-BE or CC-BY-SA-4.0.
     */
    spdxOrName: string;
    /**
     * Exact credit line printed in the PDF footer and credits page (PIC-07, PDF-03).
     */
    attribution: string;
    sourceUrl?: string;
    /**
     * False for Sclera until the signed agreement exists (PIC-08). Release builds refuse sets where this is false.
     */
    commercialUseCleared: boolean;
    modificationAllowed?: boolean;
  };
  /**
   * Concept layer mapping. One symbol can serve more than one concept.
   *
   * @minItems 1
   */
  conceptIds: [string, ...string[]];
  /**
   * Keywords per BCP 47 language tag, used by keyword retrieval and embedding text (PIC-04).
   */
  keywords: {
    /**
     * @minItems 1
     */
    [k: string]: [string, ...string[]] | undefined;
  };
  tags: {
    category: string;
    partOfDay?: ('morning' | 'midday' | 'afternoon' | 'evening' | 'night' | 'any')[];
    colour: 'colour' | 'bw' | 'both';
  };
}
