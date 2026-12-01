import type { ConceptId, PartOfDay, SymbolMetadataRecord } from '@picto/schema';
import { validateSymbol } from '@picto/schema';
import type { ConceptListEntry, ReviewStatus } from './concepts.js';
import {
  SetExistsError,
  type NewSet,
  type StoredSet,
  type SymbolRepository,
  type WriteCounts,
} from './repository.js';
import type { ConceptMapping, SetSymbolRef } from './types.js';

/** The part of `pg.Pool` this repository uses. */
export interface SqlPool {
  query<R extends object = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: R[] }>;
  connect(): Promise<SqlClient>;
}

export interface SqlClient {
  query<R extends object = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: R[] }>;
  /** `true` (or an error) discards the connection instead of returning it to the pool. */
  release(destroy?: boolean | Error): void;
}

const UNIQUE_VIOLATION = '23505';

// Upserts skip the write when nothing changed, so a rerun leaves rows (and xmin) alone.
// `xmax = 0` on the returned row means the row was inserted, not updated.
const UPSERT_CONCEPT = `
  INSERT INTO concepts (concept_id, category, part_of_day, deprecated, replaced_by)
  VALUES ($1, $2, $3, $4, $5)
  ON CONFLICT (concept_id) DO UPDATE SET
    category = EXCLUDED.category, part_of_day = EXCLUDED.part_of_day,
    deprecated = EXCLUDED.deprecated, replaced_by = EXCLUDED.replaced_by
  WHERE (concepts.category, concepts.part_of_day, concepts.deprecated, concepts.replaced_by)
    IS DISTINCT FROM (EXCLUDED.category, EXCLUDED.part_of_day, EXCLUDED.deprecated, EXCLUDED.replaced_by)
  RETURNING (xmax = 0) AS inserted`;

const UPSERT_LABEL = `
  INSERT INTO concept_labels (concept_id, locale, label, synonyms, review_status)
  VALUES ($1, $2, $3, $4, $5)
  ON CONFLICT (concept_id, locale) DO UPDATE SET
    label = EXCLUDED.label, synonyms = EXCLUDED.synonyms, review_status = EXCLUDED.review_status
  WHERE (concept_labels.label, concept_labels.synonyms, concept_labels.review_status)
    IS DISTINCT FROM (EXCLUDED.label, EXCLUDED.synonyms, EXCLUDED.review_status)
  RETURNING (xmax = 0) AS inserted`;

function count(counts: WriteCounts, rows: { inserted: boolean }[]) {
  const row = rows[0];
  if (!row) counts.unchanged += 1;
  else if (row.inserted) counts.inserted += 1;
  else counts.updated += 1;
}

export class PgSymbolRepository implements SymbolRepository {
  constructor(private readonly pool: SqlPool) {}

  private async transaction<T>(work: (client: SqlClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      client.release();
      return result;
    } catch (error) {
      // Keep the original error; a connection whose ROLLBACK failed is discarded, not pooled.
      const rollbackFailed = await client.query('ROLLBACK').then(
        () => false,
        () => true,
      );
      client.release(rollbackFailed ? true : undefined);
      throw error;
    }
  }

  async listSymbols(setId: string, setVersion: string): Promise<SymbolMetadataRecord[]> {
    const { rows } = await this.pool.query<{ symbol_id: string; record: unknown }>(
      `SELECT symbol_id, record FROM symbols WHERE set_id = $1 AND set_version = $2
        ORDER BY symbol_id COLLATE "C"`,
      [setId, setVersion],
    );
    return rows.map((r) => {
      // Boundary: JSONB read from the database (CLAUDE.md section 6).
      const result = validateSymbol(r.record);
      if (!result.ok) throw new Error(`Stored symbol record ${r.symbol_id} fails the schema`);
      return result.value;
    });
  }

  async listMappings(setId: string, setVersion: string): Promise<ConceptMapping[]> {
    const { rows } = await this.pool.query<{
      symbol_id: string;
      concept_id: string;
      method: ConceptMapping['method'];
      confidence: number;
      reviewed: boolean;
    }>(
      `SELECT symbol_id, concept_id, method, confidence, reviewed FROM symbol_concepts
        WHERE set_id = $1 AND set_version = $2
        ORDER BY symbol_id COLLATE "C", concept_id COLLATE "C"`,
      [setId, setVersion],
    );
    return rows.map((r) => ({
      symbolId: r.symbol_id,
      conceptId: r.concept_id,
      method: r.method,
      confidence: r.confidence,
      reviewed: r.reviewed,
    }));
  }

  async symbolsForConcept(setId: string, setVersion: string, conceptId: ConceptId) {
    // One row per symbol: (set, version, symbol, concept) is the table's key.
    const { rows } = await this.pool.query<{ symbol_id: string }>(
      `SELECT symbol_id FROM symbol_concepts
        WHERE set_id = $1 AND set_version = $2 AND concept_id = $3
        ORDER BY symbol_id COLLATE "C"`,
      [setId, setVersion, conceptId],
    );
    return rows.map((r) => r.symbol_id);
  }

  async upsertConcepts(entries: ConceptListEntry[]) {
    return this.transaction(async (client) => {
      const concepts: WriteCounts = { inserted: 0, updated: 0, unchanged: 0 };
      const labels: WriteCounts = { inserted: 0, updated: 0, unchanged: 0 };
      for (const e of entries) {
        const { rows } = await client.query<{ inserted: boolean }>(UPSERT_CONCEPT, [
          e.id,
          e.category,
          e.partOfDay,
          e.deprecated,
          e.replacedBy ?? null,
        ]);
        count(concepts, rows);
        for (const [locale, l] of Object.entries(e.labels)) {
          const res = await client.query<{ inserted: boolean }>(UPSERT_LABEL, [
            e.id,
            locale,
            l.label,
            l.synonyms,
            l.reviewStatus,
          ]);
          count(labels, res.rows);
        }
      }
      return { concepts, labels };
    });
  }

  async listConcepts(): Promise<ConceptListEntry[]> {
    const { rows } = await this.pool.query<{
      concept_id: string;
      category: string;
      part_of_day: PartOfDay[];
      deprecated: boolean;
      replaced_by: string | null;
      locale: string | null;
      label: string | null;
      synonyms: string[] | null;
      review_status: ReviewStatus | null;
    }>(
      `SELECT c.concept_id, c.category, c.part_of_day, c.deprecated, c.replaced_by,
              l.locale, l.label, l.synonyms, l.review_status
         FROM concepts c LEFT JOIN concept_labels l USING (concept_id)
        ORDER BY c.concept_id COLLATE "C", l.locale COLLATE "C"`,
    );
    const byId = new Map<string, ConceptListEntry>();
    for (const r of rows) {
      let entry = byId.get(r.concept_id);
      if (!entry) {
        entry = {
          id: r.concept_id,
          category: r.category,
          partOfDay: r.part_of_day,
          deprecated: r.deprecated,
          ...(r.replaced_by === null ? {} : { replacedBy: r.replaced_by }),
          labels: {},
        };
        byId.set(r.concept_id, entry);
      }
      if (r.locale !== null && r.label !== null) {
        entry.labels[r.locale] = {
          label: r.label,
          synonyms: r.synonyms ?? [],
          reviewStatus: r.review_status ?? 'draft',
        };
      }
    }
    return [...byId.values()];
  }

  async findSet(setId: string, setVersion: string): Promise<StoredSet | undefined> {
    const { rows } = await this.pool.query<{
      name: string;
      licence: string;
      attribution: string;
      source_url: string | null;
      commercial_use_cleared: boolean;
      modification_allowed: boolean | null;
      imported_at: Date;
      source_checksum: string;
      symbol_count: number;
    }>(
      `SELECT name, licence, attribution, source_url, commercial_use_cleared, modification_allowed,
              imported_at, source_checksum, symbol_count
         FROM symbol_sets WHERE set_id = $1 AND set_version = $2`,
      [setId, setVersion],
    );
    const r = rows[0];
    if (!r) return undefined;
    return {
      info: {
        setId,
        setVersion,
        name: r.name,
        licence: {
          spdxOrName: r.licence,
          attribution: r.attribution,
          ...(r.source_url === null ? {} : { sourceUrl: r.source_url }),
          commercialUseCleared: r.commercial_use_cleared,
          ...(r.modification_allowed === null
            ? {}
            : { modificationAllowed: r.modification_allowed }),
        },
      },
      sourceChecksum: r.source_checksum,
      importedAt: r.imported_at,
      symbolCount: r.symbol_count,
    };
  }

  async insertSet(set: NewSet): Promise<void> {
    const { info } = set;
    try {
      await this.transaction(async (client) => {
        await client.query(
          `INSERT INTO symbol_sets (set_id, set_version, name, licence, attribution, source_url,
             commercial_use_cleared, modification_allowed, imported_at, source_checksum, symbol_count)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            info.setId,
            info.setVersion,
            info.name,
            info.licence.spdxOrName,
            info.licence.attribution,
            info.licence.sourceUrl ?? null,
            info.licence.commercialUseCleared,
            info.licence.modificationAllowed ?? null,
            set.importedAt,
            set.sourceChecksum,
            set.records.length,
          ],
        );
        for (const record of set.records) {
          await client.query(
            `INSERT INTO symbols (set_id, set_version, symbol_id, record) VALUES ($1, $2, $3, $4)`,
            [info.setId, info.setVersion, record.symbolId, JSON.stringify(record)],
          );
        }
        for (const m of set.mappings) {
          await client.query(
            `INSERT INTO symbol_concepts (set_id, set_version, symbol_id, concept_id, method, confidence, reviewed)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              info.setId,
              info.setVersion,
              m.symbolId,
              m.conceptId,
              m.method,
              m.confidence,
              m.reviewed,
            ],
          );
        }
      });
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
        throw new SetExistsError(info.setId, info.setVersion);
      }
      throw error;
    }
  }

  async getSymbol(ref: SetSymbolRef): Promise<SymbolMetadataRecord | undefined> {
    const { rows } = await this.pool.query<{ record: unknown }>(
      `SELECT record FROM symbols WHERE set_id = $1 AND set_version = $2 AND symbol_id = $3`,
      [ref.setId, ref.setVersion, ref.symbolId],
    );
    const row = rows[0];
    if (!row) return undefined;
    // Boundary: JSONB read from the database (CLAUDE.md section 6).
    const result = validateSymbol(row.record);
    if (!result.ok) throw new Error(`Stored symbol record ${ref.symbolId} fails the schema`);
    return result.value;
  }

  async conceptsFor(ref: SetSymbolRef): Promise<ConceptId[]> {
    const { rows } = await this.pool.query<{ concept_id: string }>(
      `SELECT concept_id FROM symbol_concepts
        WHERE set_id = $1 AND set_version = $2 AND symbol_id = $3
        ORDER BY confidence DESC, concept_id COLLATE "C"`,
      [ref.setId, ref.setVersion, ref.symbolId],
    );
    return rows.map((r) => r.concept_id);
  }
}
