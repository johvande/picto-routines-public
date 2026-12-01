import { describe, expect, it } from 'vitest';
import type { EmbeddingBuildInput, SymbolEmbeddingStore } from '../embedding-store.js';

// Shared behaviour of every SymbolEmbeddingStore (in-memory fake and PostgreSQL). The
// setup must return a store where set `demo` 1.0.0 has symbols s1 to s5.

export const CONTRACT_SET = { setId: 'demo', setVersion: '1.0.0' } as const;
export const CONTRACT_SYMBOLS = ['s1', 's2', 's3', 's4', 's5'] as const;

const build = (over: Partial<EmbeddingBuildInput> = {}): EmbeddingBuildInput => ({
  ...CONTRACT_SET,
  locale: 'nl-BE',
  modelId: 'model-a',
  indexVersion: 'r1-aaaa',
  dimensions: 3,
  builtAt: new Date('2026-10-31T10:00:00Z'),
  ...over,
});

const query = (vector: number[], over: Record<string, unknown> = {}) => ({
  ...CONTRACT_SET,
  locale: 'nl-BE',
  modelId: 'model-a',
  indexVersion: 'r1-aaaa',
  vector,
  limit: 10,
  ...over,
});

export function embeddingStoreContract(name: string, setup: () => Promise<SymbolEmbeddingStore>) {
  describe(`${name}: SymbolEmbeddingStore contract`, () => {
    it('has no build before the first one', async () => {
      const store = await setup();
      expect(await store.findBuild('demo', '1.0.0', 'nl-BE')).toBeUndefined();
    });

    it('stores the build with model ID, index version, dimensions and symbol count', async () => {
      const store = await setup();
      await store.replaceBuild(build(), [
        { symbolId: 's1', embedding: [1, 0, 0] },
        { symbolId: 's2', embedding: [0, 1, 0] },
      ]);
      expect(await store.findBuild('demo', '1.0.0', 'nl-BE')).toEqual({
        ...build(),
        symbolCount: 2,
      });
      expect(await store.findBuild('demo', '1.0.0', 'en')).toBeUndefined();
    });

    it('returns nearest symbols by cosine similarity, ties by symbol ID', async () => {
      const store = await setup();
      await store.replaceBuild(build(), [
        { symbolId: 's3', embedding: [0, 1, 0] },
        { symbolId: 's1', embedding: [1, 0, 0] },
        { symbolId: 's2', embedding: [1, 1, 0] },
        { symbolId: 's4', embedding: [0, 2, 0] },
      ]);
      const hits = await store.nearest(query([0, 1, 0]));
      expect(hits.map((h) => h.symbolId)).toEqual(['s3', 's4', 's2', 's1']);
      expect(hits[0]?.similarity).toBeCloseTo(1, 5);
      expect(hits[2]?.similarity).toBeCloseTo(Math.SQRT1_2, 5);
      expect(hits[3]?.similarity).toBeCloseTo(0, 5);
      expect((await store.nearest(query([0, 1, 0], { limit: 2 }))).map((h) => h.symbolId)).toEqual([
        's3',
        's4',
      ]);
    });

    it('restricts nearest to the given symbol IDs', async () => {
      const store = await setup();
      await store.replaceBuild(build(), [
        { symbolId: 's1', embedding: [1, 0, 0] },
        { symbolId: 's2', embedding: [0, 1, 0] },
        { symbolId: 's3', embedding: [0, 0, 1] },
      ]);
      const hits = await store.nearest(query([1, 0, 0], { symbolIds: ['s3', 's2', 'missing'] }));
      expect(hits.map((h) => h.symbolId)).toEqual(['s2', 's3']);
      expect(hits[0]?.similarity).toBeCloseTo(0, 5);
      expect(await store.nearest(query([1, 0, 0], { symbolIds: [] }))).toEqual([]);
    });

    it('replacing a build swaps model and vectors and drops the old rows', async () => {
      const store = await setup();
      await store.replaceBuild(build(), [
        { symbolId: 's1', embedding: [1, 0, 0] },
        { symbolId: 's2', embedding: [0, 1, 0] },
      ]);
      const next = build({ modelId: 'model-b', indexVersion: 'r1-bbbb', dimensions: 5 });
      await store.replaceBuild(next, [{ symbolId: 's3', embedding: [0, 0, 0, 0, 1] }]);
      expect(await store.findBuild('demo', '1.0.0', 'nl-BE')).toEqual({ ...next, symbolCount: 1 });
      expect(await store.nearest(query([1, 0, 0]))).toEqual([]);
      const hits = await store.nearest(
        query([0, 0, 0, 0, 1], { modelId: 'model-b', indexVersion: 'r1-bbbb' }),
      );
      expect(hits.map((h) => h.symbolId)).toEqual(['s3']);
    });

    it('finds nothing for another model, index version or locale', async () => {
      const store = await setup();
      await store.replaceBuild(build(), [{ symbolId: 's1', embedding: [1, 0, 0] }]);
      expect(await store.nearest(query([1, 0, 0], { modelId: 'model-b' }))).toEqual([]);
      expect(await store.nearest(query([1, 0, 0], { indexVersion: 'r1-other' }))).toEqual([]);
      expect(await store.nearest(query([1, 0, 0], { locale: 'en' }))).toEqual([]);
    });

    it('keeps builds of other locales apart', async () => {
      const store = await setup();
      await store.replaceBuild(build(), [{ symbolId: 's1', embedding: [1, 0, 0] }]);
      await store.replaceBuild(build({ locale: 'en' }), [{ symbolId: 's2', embedding: [1, 0, 0] }]);
      expect((await store.nearest(query([1, 0, 0]))).map((h) => h.symbolId)).toEqual(['s1']);
      expect(
        (await store.nearest(query([1, 0, 0], { locale: 'en' }))).map((h) => h.symbolId),
      ).toEqual(['s2']);
    });

    it.each([
      ['a wrong dimension', [{ symbolId: 's1', embedding: [1, 0] }]],
      ['a non-finite value', [{ symbolId: 's1', embedding: [1, Number.NaN, 0] }]],
      ['a zero vector', [{ symbolId: 's1', embedding: [0, 0, 0] }]],
      [
        'a duplicate symbol',
        [
          { symbolId: 's1', embedding: [1, 0, 0] },
          { symbolId: 's1', embedding: [0, 1, 0] },
        ],
      ],
    ])('refuses rows with %s and keeps the previous build', async (_name, rows) => {
      const store = await setup();
      await store.replaceBuild(build(), [{ symbolId: 's2', embedding: [0, 1, 0] }]);
      await expect(store.replaceBuild(build({ modelId: 'model-b' }), rows)).rejects.toMatchObject({
        name: 'EmbeddingStoreError',
      });
      expect((await store.findBuild('demo', '1.0.0', 'nl-BE'))?.modelId).toBe('model-a');
      expect((await store.nearest(query([0, 1, 0]))).map((h) => h.symbolId)).toEqual(['s2']);
    });

    it.each([
      ['an empty model ID', { modelId: '' }],
      ['an empty index version', { indexVersion: '' }],
      ['dimensions of 0', { dimensions: 0 }],
    ])('refuses a build with %s', async (_name, over) => {
      const store = await setup();
      await expect(store.replaceBuild(build(over), [])).rejects.toMatchObject({
        name: 'EmbeddingStoreError',
      });
    });

    it('refuses a query vector that is zero, non-finite or of the wrong dimension', async () => {
      const store = await setup();
      await store.replaceBuild(build(), [{ symbolId: 's1', embedding: [1, 0, 0] }]);
      for (const vector of [
        [0, 0, 0],
        [1, Number.POSITIVE_INFINITY, 0],
      ]) {
        await expect(store.nearest(query(vector))).rejects.toMatchObject({
          name: 'EmbeddingStoreError',
        });
      }
      await expect(store.nearest(query([1, 0]))).rejects.toMatchObject({
        name: 'EmbeddingStoreError',
      });
      await expect(store.nearest(query([1, 0, 0], { limit: 0 }))).rejects.toThrow(RangeError);
    });
  });
}
