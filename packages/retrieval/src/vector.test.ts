import { MemorySymbolEmbeddingStore } from '@picto/symbols';
import { beforeEach, describe, expect, it } from 'vitest';
import { parseRetrievalConfig, type RetrievalConfig } from './config.js';
import { UnknownLocaleError } from './keyword.js';
import {
  concept,
  dutchCorpus,
  label,
  smallCorpus,
  symbol,
  type TestCorpus,
} from './testing/corpus.js';
import { createFakeEmbedder } from './testing/fake-embedder.js';
import { VectorIndexStaleError, buildVectorIndex, openVectorIndex } from './vector.js';

const config = (embedding = { queryPrefix: '', documentPrefix: '' }): RetrievalConfig =>
  parseRetrievalConfig({
    status: 'placeholder',
    hybrid: { keywordWeight: 0.6, vectorWeight: 0.4 },
    confidenceThreshold: 0.7,
    candidatePool: 20,
    embedding,
  });

const NOW = () => new Date('2026-10-31T12:00:00Z');

describe('vector index', () => {
  let corpus: TestCorpus;
  let store: MemorySymbolEmbeddingStore;
  beforeEach(async () => {
    corpus = await dutchCorpus();
    store = new MemorySymbolEmbeddingStore();
  });

  const build = (embedder = createFakeEmbedder(), cfg = config()) =>
    buildVectorIndex({
      source: corpus.repo,
      store,
      embedder,
      set: corpus.set,
      locales: ['nl-BE'],
      config: cfg,
      now: NOW,
    });
  const open = (embedder = createFakeEmbedder(), cfg = config()) =>
    openVectorIndex({ source: corpus.repo, store, embedder, set: corpus.set, config: cfg });

  it('stores the build with model ID, index version and the dimension the model returned', async () => {
    const [report] = await build(createFakeEmbedder({ dimensions: 48 }));
    expect(report).toMatchObject({
      locale: 'nl-BE',
      modelId: 'fake-trigram-48',
      dimensions: 48,
      symbols: 5,
      outcome: 'built',
    });
    expect(report?.indexVersion).toMatch(/^r2-[0-9a-f]{16}$/);
    expect(await store.findBuild('test-set', '1.0.0', 'nl-BE')).toEqual({
      setId: 'test-set',
      setVersion: '1.0.0',
      locale: 'nl-BE',
      modelId: 'fake-trigram-48',
      indexVersion: report?.indexVersion,
      dimensions: 48,
      symbolCount: 5,
      builtAt: NOW(),
    });
  });

  it('embeds one document per symbol from its keywords and concept labels and synonyms', async () => {
    const embedder = createFakeEmbedder();
    await build(embedder);
    expect(embedder.calls).toHaveLength(1);
    expect([...(embedder.calls[0] ?? [])].sort()).toEqual(
      [
        'Fietsen; met de fiets',
        'Handen wassen',
        'Jas aan; jas aandoen; winterjas',
        'Ontbijt; ontbijten',
        'Tanden poetsen; tandenpoetsen',
      ].sort(),
    );
  });

  it('sorts document terms, so the text and index version do not depend on input order', async () => {
    const versionFor = async (keywords: string[], synonyms: string[]) => {
      const c = await smallCorpus(
        [concept('meal.snack', { 'nl-BE': label('Vieruurtje', synonyms) })],
        [symbol('apple', ['meal.snack'], { 'nl-BE': keywords })],
      );
      const embedder = createFakeEmbedder();
      const [report] = await buildVectorIndex({
        source: c.repo,
        store: new MemorySymbolEmbeddingStore(),
        embedder,
        set: c.set,
        locales: ['nl-BE'],
        config: config(),
      });
      return { version: report?.indexVersion, text: embedder.calls[0]?.[0] };
    };
    const a = await versionFor(['appel', 'Appel eten'], ['tussendoortje', 'fruit']);
    const b = await versionFor(['Appel eten', 'appel'], ['fruit', 'tussendoortje']);
    expect(a.text).toBe('Appel eten; Vieruurtje; appel; fruit; tussendoortje');
    expect(b).toEqual(a);
  });

  it('leaves an up-to-date build alone', async () => {
    await build();
    const embedder = createFakeEmbedder();
    const [report] = await build(embedder);
    expect(report?.outcome).toBe('unchanged');
    expect(embedder.calls).toEqual([]);
  });

  it('finds the symbol for free phrasing of a label', async () => {
    await build();
    const hits = await (await open()).search({ label: 'tandjes poetsen', locale: 'nl-BE' });
    expect(hits[0]).toMatchObject({
      conceptId: 'hygiene.brush-teeth',
      symbol: { kind: 'set', setId: 'test-set', setVersion: '1.0.0', symbolId: 'teeth' },
    });
    expect(hits[0]?.similarity).toBeGreaterThan(hits[1]?.similarity ?? 1);
    expect(hits).toHaveLength(5);
    expect(await (await open()).search({ label: 'x', locale: 'nl' }, { limit: 2 })).toHaveLength(2);
  });

  it('also returns the similarity of requested symbols outside the limit', async () => {
    await build();
    const index = await open();
    const all = await index.search({ label: 'tandjes poetsen', locale: 'nl-BE' });
    const last = all.at(-1);
    const hits = await index.search(
      { label: 'tandjes poetsen', locale: 'nl-BE' },
      { limit: 1, alsoSymbolIds: [last?.symbol.symbolId ?? ''] },
    );
    expect(hits.map((h) => h.symbol.symbolId)).toEqual([
      all[0]?.symbol.symbolId,
      last?.symbol.symbolId,
    ]);
    expect(hits[1]?.similarity).toBe(last?.similarity);
  });

  it('refuses to search without a build', async () => {
    await expect((await open()).search({ label: 'jas', locale: 'nl-BE' })).rejects.toMatchObject({
      name: 'VectorIndexStaleError',
      reason: 'missing',
    });
  });

  it('refuses to search after a model change until the index is rebuilt', async () => {
    await build();
    const other = createFakeEmbedder({ dimensions: 32 });
    const error = await (
      await open(other)
    )
      .search({ label: 'jas', locale: 'nl-BE' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(VectorIndexStaleError);
    expect(error).toMatchObject({ reason: 'model-changed' });
    const [report] = await build(other);
    expect(report?.outcome).toBe('built');
    expect(await (await open(other)).search({ label: 'jas', locale: 'nl-BE' })).toHaveLength(5);
  });

  it('refuses to search when the documents changed (a new synonym)', async () => {
    await build();
    await corpus.repo.upsertConcepts([
      concept('travel.cycle', { 'nl-BE': label('Fietsen', ['met de fiets', 'trappen']) }),
    ]);
    await expect((await open()).search({ label: 'fiets', locale: 'nl-BE' })).rejects.toMatchObject({
      reason: 'index-changed',
    });
  });

  it('puts the document prefix in the index version and the query prefix before queries', async () => {
    await build();
    const prefixed = config({ queryPrefix: 'query: ', documentPrefix: 'passage: ' });
    await expect(
      (await open(createFakeEmbedder(), prefixed)).search({ label: 'jas', locale: 'nl-BE' }),
    ).rejects.toMatchObject({ reason: 'index-changed' });
    const embedder = createFakeEmbedder();
    await build(embedder, prefixed);
    expect(embedder.calls[0]?.every((t) => t.startsWith('passage: '))).toBe(true);
    await (await open(embedder, prefixed)).search({ label: 'jas', locale: 'nl-BE' });
    expect(embedder.calls.at(-1)).toEqual(['query: jas']);
  });

  it('refuses a model that now returns another dimension under the same ID', async () => {
    await build(createFakeEmbedder({ modelId: 'same', dimensions: 64 }));
    const index = await open(createFakeEmbedder({ modelId: 'same', dimensions: 32 }));
    await expect(index.search({ label: 'jas', locale: 'nl-BE' })).rejects.toMatchObject({
      reason: 'dimensions-changed',
    });
  });

  it('returns nothing for a language without documents, with no build needed', async () => {
    const embedder = createFakeEmbedder();
    const [report] = await buildVectorIndex({
      source: corpus.repo,
      store,
      embedder,
      set: corpus.set,
      locales: ['bg'],
      config: config(),
    });
    expect(report).toMatchObject({
      locale: 'bg-BG',
      outcome: 'empty',
      symbols: 0,
      dimensions: null,
    });
    expect(await (await open(embedder)).search({ label: 'чай', locale: 'bg' })).toEqual([]);
    expect(embedder.calls).toEqual([]);
  });

  it('refuses locales that are not in the registry', async () => {
    await expect((await open()).search({ label: 'x', locale: 'xx' })).rejects.toThrow(
      UnknownLocaleError,
    );
    await expect(
      buildVectorIndex({
        source: corpus.repo,
        store,
        embedder: createFakeEmbedder(),
        set: corpus.set,
        locales: ['xx'],
        config: config(),
      }),
    ).rejects.toThrow(UnknownLocaleError);
  });

  it('gives a symbol mapped to two concepts one candidate per concept', async () => {
    const shared = await smallCorpus(
      [
        concept('meal.snack', { 'nl-BE': label('Vieruurtje') }),
        concept('meal.fruit', { 'nl-BE': label('Fruit eten') }),
      ],
      [symbol('apple', ['meal.fruit', 'meal.snack'], { 'nl-BE': ['appel'] })],
    );
    const args = { source: shared.repo, store, set: shared.set, config: config() };
    await buildVectorIndex({ ...args, embedder: createFakeEmbedder(), locales: ['nl-BE'] });
    const hits = await (
      await openVectorIndex({ ...args, embedder: createFakeEmbedder() })
    ).search({ label: 'fruit', locale: 'nl-BE' });
    expect(hits.map((h) => h.conceptId).sort()).toEqual(['meal.fruit', 'meal.snack']);
    expect(hits[0]?.similarity).toBe(hits[1]?.similarity);
  });

  it('caps the number of symbols, not candidates: limit 1 keeps every concept of the top symbol', async () => {
    const shared = await smallCorpus(
      [
        concept('meal.snack', { 'nl-BE': label('Vieruurtje') }),
        concept('meal.fruit', { 'nl-BE': label('Fruit eten') }),
        concept('meal.bread', { 'nl-BE': label('Boterham') }),
        concept('meal.drink', { 'nl-BE': label('Drinken') }),
      ],
      [
        symbol('apple', ['meal.fruit', 'meal.snack'], { 'nl-BE': ['appel'] }),
        symbol('bread', ['meal.bread'], { 'nl-BE': ['brood'] }),
        symbol('cup', ['meal.drink', 'meal.snack'], { 'nl-BE': ['beker'] }),
      ],
    );
    const args = { source: shared.repo, store, set: shared.set, config: config() };
    await buildVectorIndex({ ...args, embedder: createFakeEmbedder(), locales: ['nl-BE'] });
    const index = await openVectorIndex({ ...args, embedder: createFakeEmbedder() });
    const query = { label: 'fruit eten', locale: 'nl-BE' };
    const all = await index.search(query, { limit: 10 });
    expect(all[0]?.symbol.symbolId).toBe('apple');
    const real = (symbolId: string, conceptId: string) =>
      all.find((h) => h.symbol.symbolId === symbolId && h.conceptId === conceptId)?.similarity;

    const top = await index.search(query, { limit: 1 });
    expect(top.map((h) => [h.symbol.symbolId, h.conceptId, h.similarity])).toEqual([
      ['apple', 'meal.fruit', real('apple', 'meal.fruit')],
      ['apple', 'meal.snack', real('apple', 'meal.snack')],
    ]);

    const withExtra = await index.search(query, { limit: 1, alsoSymbolIds: ['cup'] });
    expect(withExtra.map((h) => [h.symbol.symbolId, h.conceptId, h.similarity])).toEqual([
      ['apple', 'meal.fruit', real('apple', 'meal.fruit')],
      ['apple', 'meal.snack', real('apple', 'meal.snack')],
      ['cup', 'meal.drink', real('cup', 'meal.drink')],
      ['cup', 'meal.snack', real('cup', 'meal.snack')],
    ]);
  });
});
