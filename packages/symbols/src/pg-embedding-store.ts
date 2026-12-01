import {
  checkBuild,
  checkQuery,
  type EmbeddingBuild,
  type EmbeddingBuildInput,
  type NearestQuery,
  type NearestSymbol,
  type SymbolEmbeddingStore,
  type SymbolVector,
} from './embedding-store.js';
import type { SqlPool } from './pg-repository.js';

// PostgreSQL store for symbol embeddings (pgvector, BE-04). Tables from migrations 0001 and
// 0002. Search is an exact cosine scan of one build (`<=>`), which is fine at the size of
// one set version; an ANN index per model and dimension is open question S09-6.

interface BuildRow {
  set_id: string;
  set_version: string;
  locale: string;
  embedding_model_id: string;
  index_version: string;
  dimensions: number;
  symbol_count: number;
  built_at: Date;
}

const toBuild = (row: BuildRow): EmbeddingBuild => ({
  setId: row.set_id,
  setVersion: row.set_version,
  locale: row.locale,
  modelId: row.embedding_model_id,
  indexVersion: row.index_version,
  dimensions: row.dimensions,
  symbolCount: row.symbol_count,
  builtAt: new Date(row.built_at),
});

/** pgvector text form; JSON number syntax is accepted by its parser. */
const vectorLiteral = (v: readonly number[]) => JSON.stringify(v);

export class PgSymbolEmbeddingStore implements SymbolEmbeddingStore {
  constructor(private readonly pool: SqlPool) {}

  async findBuild(setId: string, setVersion: string, locale: string) {
    const { rows } = await this.pool.query<BuildRow>(
      `SELECT * FROM symbol_embedding_builds WHERE set_id = $1 AND set_version = $2 AND locale = $3`,
      [setId, setVersion, locale],
    );
    return rows[0] ? toBuild(rows[0]) : undefined;
  }

  async replaceBuild(build: EmbeddingBuildInput, vectors: SymbolVector[]) {
    checkBuild(build, vectors);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Deleting the build deletes its vectors (foreign key with ON DELETE CASCADE).
      await client.query(
        `DELETE FROM symbol_embedding_builds WHERE set_id = $1 AND set_version = $2 AND locale = $3`,
        [build.setId, build.setVersion, build.locale],
      );
      await client.query(
        `INSERT INTO symbol_embedding_builds (set_id, set_version, locale, embedding_model_id,
           index_version, dimensions, symbol_count, built_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          build.setId,
          build.setVersion,
          build.locale,
          build.modelId,
          build.indexVersion,
          build.dimensions,
          vectors.length,
          build.builtAt,
        ],
      );
      if (vectors.length > 0) {
        await client.query(
          `INSERT INTO symbol_embeddings (set_id, set_version, symbol_id, locale, embedding,
             dimensions, embedding_model_id, index_version)
           SELECT $1, $2, v.symbol_id, $3, v.embedding::vector, $4, $5, $6
             FROM unnest($7::text[], $8::text[]) AS v(symbol_id, embedding)`,
          [
            build.setId,
            build.setVersion,
            build.locale,
            build.dimensions,
            build.modelId,
            build.indexVersion,
            vectors.map((v) => v.symbolId),
            vectors.map((v) => vectorLiteral(v.embedding)),
          ],
        );
      }
      await client.query('COMMIT');
      client.release();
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

  async nearest(query: NearestQuery): Promise<NearestSymbol[]> {
    const { rows: builds } = await this.pool.query<{ dimensions: number }>(
      `SELECT dimensions FROM symbol_embedding_builds
        WHERE set_id = $1 AND set_version = $2 AND locale = $3
          AND embedding_model_id = $4 AND index_version = $5`,
      [query.setId, query.setVersion, query.locale, query.modelId, query.indexVersion],
    );
    const dimensions = builds[0]?.dimensions;
    checkQuery(query, dimensions);
    if (dimensions === undefined) return [];
    const { rows } = await this.pool.query<{ symbol_id: string; similarity: number }>(
      `SELECT symbol_id, 1 - (embedding <=> $6::vector) AS similarity
         FROM symbol_embeddings
        WHERE set_id = $1 AND set_version = $2 AND locale = $3
          AND embedding_model_id = $4 AND index_version = $5
          AND ($8::text[] IS NULL OR symbol_id = ANY ($8::text[]))
        ORDER BY embedding <=> $6::vector, symbol_id COLLATE "C"
        LIMIT $7`,
      [
        query.setId,
        query.setVersion,
        query.locale,
        query.modelId,
        query.indexVersion,
        vectorLiteral(query.vector),
        query.limit,
        query.symbolIds ?? null,
      ],
    );
    return rows.map((r) => ({ symbolId: r.symbol_id, similarity: Number(r.similarity) }));
  }
}
