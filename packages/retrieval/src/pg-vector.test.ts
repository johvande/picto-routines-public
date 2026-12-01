import {
  MemorySymbolEmbeddingStore,
  PgSymbolEmbeddingStore,
  PgSymbolRepository,
} from '@picto/symbols';
import { createTestSchema } from '@picto/symbols/testing/pg-test-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadRetrievalConfig } from './config.js';
import { buildKeywordIndex } from './keyword.js';
import { createRetriever } from './match.js';
import {
  concept,
  dutchCorpus,
  label,
  smallCorpus,
  symbol,
  type TestCorpus,
} from './testing/corpus.js';
import { createFakeEmbedder } from './testing/fake-embedder.js';
import { buildVectorIndex, openVectorIndex } from './vector.js';

// The pgvector path end to end, on the small Dutch test set: a full set import here would
// run beside the symbols package's own fixture import against the same dev database.

const databaseUrl = process.env['PICTO_DATABASE_URL'];
const CTX = {
  childId: '00000000-0000-4000-8000-000000000001',
  accountId: '00000000-0000-4000-8000-000000000002',
};

if (databaseUrl) {
  describe('vector index in PostgreSQL with pgvector (database)', () => {
    let db: Awaited<ReturnType<typeof createTestSchema>>;
    let corpus: TestCorpus;
    beforeAll(async () => {
      db = await createTestSchema(databaseUrl);
      corpus = await dutchCorpus(new PgSymbolRepository(db.pool));
    });
    afterAll(async () => {
      await db.drop();
    });

    it('builds the index once, with model ID and index version on every row', async () => {
      const config = await loadRetrievalConfig();
      const store = new PgSymbolEmbeddingStore(db.pool);
      const args = { source: corpus.repo, store, set: corpus.set, locales: ['nl-BE'], config };
      const [first] = await buildVectorIndex({ ...args, embedder: createFakeEmbedder() });
      expect(first).toMatchObject({
        outcome: 'built',
        modelId: 'fake-trigram-64',
        dimensions: 64,
        symbols: 5,
      });
      const [again] = await buildVectorIndex({ ...args, embedder: createFakeEmbedder() });
      expect(again?.outcome).toBe('unchanged');

      const { rows } = await db.pool.query(
        `SELECT embedding_model_id AS m, index_version AS v, dimensions AS d, count(*)::int AS n
           FROM symbol_embeddings GROUP BY 1, 2, 3`,
      );
      expect(rows).toEqual([{ m: 'fake-trigram-64', v: first?.indexVersion, d: 64, n: 5 }]);
    });

    it('ranks the same with pgvector as with the in-memory store', async () => {
      const config = await loadRetrievalConfig();
      const { repo, set } = corpus;
      const keyword = await buildKeywordIndex(repo, set);
      const retrieverWith = async (store: PgSymbolEmbeddingStore | MemorySymbolEmbeddingStore) => {
        const embedder = createFakeEmbedder();
        await buildVectorIndex({ source: repo, store, embedder, set, locales: ['nl-BE'], config });
        return createRetriever({
          set,
          keyword,
          vectors: await openVectorIndex({ source: repo, store, embedder, set, config }),
          config,
        });
      };
      const pg = await retrieverWith(new PgSymbolEmbeddingStore(db.pool));
      const memory = await retrieverWith(new MemorySymbolEmbeddingStore());
      for (const label of ['Tanden poetsen', 'tandjes poetsen', 'jas aandoen', 'fietsen']) {
        const ranked = async (r: typeof pg) =>
          (await r.rank({ label, locale: 'nl-BE' })).map((c) => [c.conceptId, c.symbol.symbolId]);
        expect(await ranked(pg)).toEqual(await ranked(memory));
      }
      const resolved = await pg.match(
        { label: 'Tanden poetsen', locale: 'nl-BE' },
        { ...CTX, setId: set.setId },
      );
      expect(resolved.conceptId).toBe('hygiene.brush-teeth');
      expect(resolved.symbol.kind).toBe('set');
    });
  });

  describe('vector limit in PostgreSQL counts symbols (database)', () => {
    let db: Awaited<ReturnType<typeof createTestSchema>>;
    beforeAll(async () => {
      db = await createTestSchema(databaseUrl);
    });
    afterAll(async () => {
      await db.drop();
    });

    it('limit 1 keeps every concept of the top symbol, and of alsoSymbolIds, with real similarity', async () => {
      const config = await loadRetrievalConfig();
      const shared = await smallCorpus(
        [
          concept('meal.snack', { 'nl-BE': label('Vieruurtje') }),
          concept('meal.fruit', { 'nl-BE': label('Fruit eten') }),
          concept('meal.drink', { 'nl-BE': label('Drinken') }),
        ],
        [
          symbol('apple', ['meal.fruit', 'meal.snack'], { 'nl-BE': ['appel'] }),
          symbol('cup', ['meal.drink', 'meal.snack'], { 'nl-BE': ['beker'] }),
        ],
        new PgSymbolRepository(db.pool),
      );
      const store = new PgSymbolEmbeddingStore(db.pool);
      const embedder = createFakeEmbedder();
      const args = { source: shared.repo, store, embedder, set: shared.set, config };
      await buildVectorIndex({ ...args, locales: ['nl-BE'] });
      const index = await openVectorIndex(args);
      const query = { label: 'fruit eten', locale: 'nl-BE' };
      const all = await index.search(query, { limit: 10 });
      const row = (symbolId: string, conceptId: string) => [
        symbolId,
        conceptId,
        all.find((h) => h.symbol.symbolId === symbolId && h.conceptId === conceptId)?.similarity,
      ];
      const pick = (hits: typeof all) =>
        hits.map((h) => [h.symbol.symbolId, h.conceptId, h.similarity]);
      expect(pick(await index.search(query, { limit: 1 }))).toEqual([
        row('apple', 'meal.fruit'),
        row('apple', 'meal.snack'),
      ]);
      expect(pick(await index.search(query, { limit: 1, alsoSymbolIds: ['cup'] }))).toEqual([
        row('apple', 'meal.fruit'),
        row('apple', 'meal.snack'),
        row('cup', 'meal.drink'),
        row('cup', 'meal.snack'),
      ]);
    });
  });
} else {
  describe.skip('vector index in PostgreSQL (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
