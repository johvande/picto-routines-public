import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgSymbolEmbeddingStore } from './pg-embedding-store.js';
import {
  CONTRACT_SET,
  CONTRACT_SYMBOLS,
  embeddingStoreContract,
} from './testing/embedding-store-contract.js';
import { createTestSchema } from './testing/pg-test-db.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];

if (databaseUrl) {
  describe('PgSymbolEmbeddingStore (database)', () => {
    let db: Awaited<ReturnType<typeof createTestSchema>>;
    beforeAll(async () => {
      db = await createTestSchema(databaseUrl);
    });
    afterAll(async () => {
      await db.drop();
    });

    /** Empties the tables and inserts set demo 1.0.0 with symbols s1 to s5. */
    async function reset() {
      // Few round trips: this suite runs beside the fixture import test on the same database.
      await db.pool.query('TRUNCATE symbol_sets CASCADE');
      await db.pool.query(
        `WITH new_set AS (
           INSERT INTO symbol_sets (set_id, set_version, name, licence, attribution,
             commercial_use_cleared, imported_at, source_checksum, symbol_count)
           VALUES ($1, $2, 'Demo', 'CC0-1.0', 'Demo', false, now(), repeat('0', 64), 5)
           RETURNING set_id, set_version)
         INSERT INTO symbols (set_id, set_version, symbol_id, record)
         SELECT new_set.set_id, new_set.set_version, s, '{}' FROM new_set, unnest($3::text[]) AS s`,
        [CONTRACT_SET.setId, CONTRACT_SET.setVersion, [...CONTRACT_SYMBOLS]],
      );
      return new PgSymbolEmbeddingStore(db.pool);
    }

    embeddingStoreContract('PostgreSQL', reset);

    const build = {
      ...CONTRACT_SET,
      locale: 'nl-BE',
      modelId: 'model-a',
      indexVersion: 'r1-aaaa',
      dimensions: 3,
      builtAt: new Date('2026-10-31T10:00:00Z'),
    };

    it('stores the model ID, index version and dimensions on every vector row', async () => {
      const store = await reset();
      await store.replaceBuild(build, [
        { symbolId: 's1', embedding: [1, 0, 0] },
        { symbolId: 's2', embedding: [0, 1, 0] },
      ]);
      const { rows } = await db.pool.query(
        `SELECT symbol_id, embedding_model_id, index_version, dimensions, vector_dims(embedding) AS d
           FROM symbol_embeddings ORDER BY symbol_id`,
      );
      expect(rows).toEqual([
        {
          symbol_id: 's1',
          embedding_model_id: 'model-a',
          index_version: 'r1-aaaa',
          dimensions: 3,
          d: 3,
        },
        {
          symbol_id: 's2',
          embedding_model_id: 'model-a',
          index_version: 'r1-aaaa',
          dimensions: 3,
          d: 3,
        },
      ]);
    });

    it('refuses vector rows that do not belong to the current build', async () => {
      const store = await reset();
      await store.replaceBuild(build, [{ symbolId: 's1', embedding: [1, 0, 0] }]);
      await expect(
        db.pool.query(
          `INSERT INTO symbol_embeddings (set_id, set_version, symbol_id, locale, embedding,
             dimensions, embedding_model_id, index_version)
           VALUES ('demo', '1.0.0', 's2', 'nl-BE', '[1,0,0]', 3, 'model-b', 'r1-aaaa')`,
        ),
      ).rejects.toMatchObject({ code: '23503' });
    });

    it('refuses vectors for an unknown symbol and keeps the previous build', async () => {
      const store = await reset();
      await store.replaceBuild(build, [{ symbolId: 's1', embedding: [1, 0, 0] }]);
      await expect(
        store.replaceBuild({ ...build, modelId: 'model-b' }, [
          { symbolId: 'missing', embedding: [1, 0, 0] },
        ]),
      ).rejects.toThrow();
      expect((await store.findBuild('demo', '1.0.0', 'nl-BE'))?.modelId).toBe('model-a');
    });

    it('drops builds and vectors with their set', async () => {
      const store = await reset();
      await store.replaceBuild(build, [{ symbolId: 's1', embedding: [1, 0, 0] }]);
      await db.pool.query('DELETE FROM symbol_sets');
      const { rows } = await db.pool.query(
        `SELECT (SELECT count(*) FROM symbol_embedding_builds)::int AS b,
                (SELECT count(*) FROM symbol_embeddings)::int AS e`,
      );
      expect(rows[0]).toEqual({ b: 0, e: 0 });
    });
  });
} else {
  describe.skip('PgSymbolEmbeddingStore (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
