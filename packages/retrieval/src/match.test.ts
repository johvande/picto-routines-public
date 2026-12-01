import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { validateRoutine, type Routine } from '@picto/schema';
import { MemorySymbolEmbeddingStore } from '@picto/symbols';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseRetrievalConfig, type RetrievalConfig } from './config.js';
import { buildKeywordIndex } from './keyword.js';
import {
  EmptyLabelError,
  NotEnoughCandidatesError,
  createRetriever,
  type MatchResult,
  type Retriever,
  type SymbolMemory,
} from './match.js';
import {
  concept,
  dutchCorpus,
  label,
  smallCorpus,
  symbol,
  type TestCorpus,
} from './testing/corpus.js';
import { createFakeEmbedder } from './testing/fake-embedder.js';
import { buildVectorIndex, openVectorIndex, type VectorIndex } from './vector.js';

const CTX = {
  childId: '00000000-0000-4000-8000-000000000001',
  accountId: '00000000-0000-4000-8000-000000000002',
  setId: 'test-set',
};

const config = (over: Partial<Record<string, unknown>> = {}): RetrievalConfig =>
  parseRetrievalConfig({
    status: 'placeholder',
    hybrid: { keywordWeight: 0.6, vectorWeight: 0.4 },
    confidenceThreshold: 0.7,
    candidatePool: 20,
    embedding: { queryPrefix: '', documentPrefix: '' },
    ...over,
  });

async function retrieverFor(
  corpus: TestCorpus,
  cfg: RetrievalConfig,
  memory?: SymbolMemory,
): Promise<Retriever> {
  const store = new MemorySymbolEmbeddingStore();
  const embedder = createFakeEmbedder();
  const args = { source: corpus.repo, store, embedder, set: corpus.set, config: cfg };
  await buildVectorIndex({ ...args, locales: ['nl-BE'] });
  return createRetriever({
    set: corpus.set,
    keyword: await buildKeywordIndex(corpus.repo, corpus.set),
    vectors: await openVectorIndex(args),
    config: cfg,
    memory,
  });
}

/** Puts a match result on the first step of the Dutch example routine and validates it. */
async function validatesAsStep(result: MatchResult) {
  const schemaDir = dirname(
    createRequire(import.meta.url).resolve('@picto/schema/routine.schema.json'),
  );
  const routine = JSON.parse(
    await readFile(join(schemaDir, 'examples', 'nl-BE-ochtend.routine.json'), 'utf8'),
  ) as Routine;
  const [first] = routine.steps;
  if (!first) throw new Error('example has no steps');
  first.conceptId = result.conceptId;
  first.symbol = result.symbol;
  first.match = result.match;
  return validateRoutine(routine);
}

describe('hybrid ranking', () => {
  let corpus: TestCorpus;
  beforeAll(async () => {
    corpus = await dutchCorpus();
  });

  it('scores keywordWeight * keyword + vectorWeight * max(0, similarity)', async () => {
    const keyword = {
      search: () => [
        { conceptId: 'a.one', symbol: setSymbol('one'), score: 1 },
        { conceptId: 'a.two', symbol: setSymbol('two'), score: 0.5 },
      ],
    };
    const vectors: VectorIndex = {
      search: async () => [
        { conceptId: 'a.two', symbol: setSymbol('two'), similarity: 0.9 },
        { conceptId: 'a.three', symbol: setSymbol('three'), similarity: 0.8 },
        { conceptId: 'a.four', symbol: setSymbol('four'), similarity: -0.4 },
      ],
    };
    const retriever = createRetriever({ set: corpus.set, keyword, vectors, config: config() });
    expect(await retriever.rank({ label: 'x', locale: 'nl-BE' })).toEqual([
      {
        conceptId: 'a.two',
        symbol: setSymbol('two'),
        score: 0.66,
        keywordScore: 0.5,
        vectorScore: 0.9,
      },
      { conceptId: 'a.one', symbol: setSymbol('one'), score: 0.6, keywordScore: 1, vectorScore: 0 },
      {
        conceptId: 'a.three',
        symbol: setSymbol('three'),
        score: 0.32,
        keywordScore: 0,
        vectorScore: 0.8,
      },
      {
        conceptId: 'a.four',
        symbol: setSymbol('four'),
        score: 0,
        keywordScore: 0,
        vectorScore: -0.4,
      },
    ]);
  });

  it('measures the vector similarity of keyword hits outside the vector pool', async () => {
    const keyword = {
      search: () => [{ conceptId: 'a.one', symbol: setSymbol('one'), score: 1 }],
    };
    const asked: (string[] | undefined)[] = [];
    const vectors: VectorIndex = {
      search: async (_q, opts) => {
        asked.push(opts?.alsoSymbolIds);
        return [
          { conceptId: 'a.two', symbol: setSymbol('two'), similarity: 0.9 },
          { conceptId: 'a.one', symbol: setSymbol('one'), similarity: 0.8 },
        ];
      },
    };
    const retriever = createRetriever({ set: corpus.set, keyword, vectors, config: config() });
    const [top] = await retriever.rank({ label: 'x', locale: 'nl-BE' });
    expect(asked).toEqual([['one']]);
    expect(top).toMatchObject({ conceptId: 'a.one', keywordScore: 1, vectorScore: 0.8 });
  });

  it('follows the weights in config', async () => {
    const vectorOnly = await retrieverFor(
      corpus,
      config({ hybrid: { keywordWeight: 0, vectorWeight: 1 } }),
    );
    const keywordOnly = await retrieverFor(
      corpus,
      config({ hybrid: { keywordWeight: 1, vectorWeight: 0 } }),
    );
    const [v] = await vectorOnly.rank({ label: 'Jas aan', locale: 'nl-BE' });
    const [k] = await keywordOnly.rank({ label: 'Jas aan', locale: 'nl-BE' });
    expect(v?.score).toBe(v?.vectorScore);
    expect(k?.score).toBe(1);
  });

  it('sees every concept of each symbol in the vector pool, with its real similarity', async () => {
    const shared = await smallCorpus(
      [
        concept('meal.snack', { 'nl-BE': label('Vieruurtje') }),
        concept('meal.fruit', { 'nl-BE': label('Fruit eten') }),
        concept('meal.bread', { 'nl-BE': label('Boterham') }),
        concept('meal.drink', { 'nl-BE': label('Drinken') }),
      ],
      [
        symbol('apple', ['meal.fruit', 'meal.snack'], { 'nl-BE': ['appel'] }),
        symbol('bread', ['meal.bread', 'meal.snack'], { 'nl-BE': ['brood'] }),
        symbol('cup', ['meal.drink', 'meal.snack'], { 'nl-BE': ['beker'] }),
        symbol('pear', ['meal.fruit', 'meal.drink'], { 'nl-BE': ['peer'] }),
      ],
    );
    // A pool of 3 symbols and no keyword hit: before the fix the pool held 3 candidates.
    const retriever = await retrieverFor(shared, config({ candidatePool: 3 }));
    const ranked = await retriever.rank({ label: 'appeltjes', locale: 'nl-BE' });
    expect(ranked.every((c) => c.keywordScore === 0)).toBe(true);
    const bySymbol = new Map<string, typeof ranked>();
    for (const c of ranked) {
      bySymbol.set(c.symbol.symbolId, [...(bySymbol.get(c.symbol.symbolId) ?? []), c]);
    }
    expect(bySymbol.size).toBe(3);
    for (const [, list] of bySymbol) {
      expect(list).toHaveLength(2);
      expect(list[0]?.vectorScore).toBe(list[1]?.vectorScore);
    }
    expect(
      bySymbol
        .get('apple')
        ?.map((c) => c.conceptId)
        .sort(),
    ).toEqual(['meal.fruit', 'meal.snack']);
  });

  it('clamps the hybrid score to 0..1', async () => {
    const keyword = { search: () => [{ conceptId: 'a.one', symbol: setSymbol('one'), score: 1 }] };
    const vectors: VectorIndex = {
      search: async () => [{ conceptId: 'a.one', symbol: setSymbol('one'), similarity: 1.5 }],
    };
    const retriever = createRetriever({ set: corpus.set, keyword, vectors, config: config() });
    const [top] = await retriever.rank({ label: 'x', locale: 'nl-BE' });
    expect(top?.score).toBe(1);
  });

  function setSymbol(symbolId: string) {
    return { kind: 'set' as const, setId: 'test-set', setVersion: '1.0.0', symbolId };
  }
});

describe('labels of another language', () => {
  it('an nl query ignores en labels and an en query ignores nl labels', async () => {
    const corpus = await smallCorpus(
      [
        concept('hygiene.brush-teeth', {
          'nl-BE': label('Tanden poetsen'),
          'en-GB': label('Brush teeth'),
        }),
        concept('hygiene.wash-hands', {
          'nl-BE': label('Handen wassen'),
          'en-GB': label('Wash hands'),
        }),
      ],
      [
        symbol('teeth', ['hygiene.brush-teeth'], {
          'nl-BE': ['tandenborstel'],
          'en-GB': ['toothbrush'],
        }),
        symbol('hands', ['hygiene.wash-hands'], { 'nl-BE': ['zeep'], 'en-GB': ['soap'] }),
      ],
    );
    const store = new MemorySymbolEmbeddingStore();
    const embedder = createFakeEmbedder();
    const args = { source: corpus.repo, store, embedder, set: corpus.set, config: config() };
    await buildVectorIndex({ ...args, locales: ['nl-BE', 'en-GB'] });
    const documents = embedder.calls.flat();
    expect([...documents].sort()).toEqual(
      [
        'Brush teeth; toothbrush',
        'Wash hands; soap',
        'Handen wassen; zeep',
        'Tanden poetsen; tandenborstel',
      ].sort(),
    );
    const retriever = createRetriever({
      set: corpus.set,
      keyword: await buildKeywordIndex(corpus.repo, corpus.set),
      vectors: await openVectorIndex(args),
      config: config(),
    });
    const nl = await retriever.rank({ label: 'Brush teeth', locale: 'nl-BE' });
    const en = await retriever.rank({ label: 'Tanden poetsen', locale: 'en-GB' });
    expect(nl.every((c) => c.keywordScore === 0)).toBe(true);
    expect(en.every((c) => c.keywordScore === 0)).toBe(true);
    // The other language's exact label is not in this language's vectors either.
    expect(nl.every((c) => c.score < 0.7)).toBe(true);
    expect(en.every((c) => c.score < 0.7)).toBe(true);
    const [nlExact] = await retriever.rank({ label: 'Tanden poetsen', locale: 'nl-BE' });
    const [enExact] = await retriever.rank({ label: 'Brush teeth', locale: 'en-GB' });
    expect(nlExact).toMatchObject({ conceptId: 'hygiene.brush-teeth', keywordScore: 1 });
    expect(enExact).toMatchObject({ conceptId: 'hygiene.brush-teeth', keywordScore: 1 });
  });
});

describe('match()', () => {
  let corpus: TestCorpus;
  let retriever: Retriever;
  beforeAll(async () => {
    corpus = await dutchCorpus();
    retriever = await retrieverFor(corpus, config());
  });

  it('resolves an exact label above the threshold with method hybrid-retrieval', async () => {
    const result = await retriever.match({ label: 'Tanden poetsen', locale: 'nl-BE' }, CTX);
    expect(result).toMatchObject({
      conceptId: 'hygiene.brush-teeth',
      symbol: { kind: 'set', setId: 'test-set', setVersion: '1.0.0', symbolId: 'teeth' },
      match: { method: 'hybrid-retrieval' },
      signal: 'hybrid',
    });
    expect(result.match.confidence).toBeGreaterThanOrEqual(0.7);
    expect(result.match.candidates).toBeUndefined();
    expect((await validatesAsStep(result)).ok).toBe(true);
  });

  it('leaves a weak match unresolved with exactly 3 candidates', async () => {
    const result = await retriever.match({ label: 'tandjes poetsen', locale: 'nl-BE' }, CTX);
    expect(result.symbol).toEqual({ kind: 'unresolved' });
    expect(result.match.method).toBe('hybrid-retrieval');
    expect(result.match.confidence).toBeLessThan(0.7);
    expect(result.match.candidates).toHaveLength(3);
    expect(result.match.candidates?.[0]?.conceptId).toBe('hygiene.brush-teeth');
    expect(result.conceptId).toBe('hygiene.brush-teeth');
    for (const c of result.match.candidates ?? []) expect(c.symbol.kind).toBe('set');
    expect((await validatesAsStep(result)).ok).toBe(true);
  });

  it('finds free phrasing through vectors alone when no keyword matches', async () => {
    const result = await retriever.match({ label: 'tandjespoetsen', locale: 'nl-BE' }, CTX);
    expect(result.signal).toBe('vector');
    expect(result.match.candidates?.[0]?.conceptId).toBe('hygiene.brush-teeth');
  });

  it('uses the threshold from config', async () => {
    const strict = await retrieverFor(corpus, config({ confidenceThreshold: 1 }));
    const loose = await retrieverFor(corpus, config({ confidenceThreshold: 0 }));
    expect(
      (await strict.match({ label: 'Tanden poetsen', locale: 'nl-BE' }, CTX)).symbol.kind,
    ).toBe('unresolved');
    expect(
      (await loose.match({ label: 'tandjes poetsen', locale: 'nl-BE' }, CTX)).symbol.kind,
    ).toBe('set');
  });

  it('shows 3 different symbols when one symbol maps to two concepts', async () => {
    const shared = await smallCorpus(
      [
        concept('meal.snack', { 'nl-BE': label('Vieruurtje') }),
        concept('meal.fruit', { 'nl-BE': label('Fruit eten') }),
        concept('meal.soup', { 'nl-BE': label('Soep') }),
        concept('meal.drink', { 'nl-BE': label('Drinken') }),
      ],
      [
        symbol('apple', ['meal.fruit', 'meal.snack'], { 'nl-BE': ['appel'] }),
        symbol('soup', ['meal.soup'], { 'nl-BE': ['Soep'] }),
        symbol('cup', ['meal.drink'], { 'nl-BE': ['beker'] }),
      ],
    );
    const result = await (
      await retrieverFor(shared, config({ confidenceThreshold: 1 }))
    ).match({ label: 'fruit', locale: 'nl-BE' }, { ...CTX });
    const ids = result.match.candidates?.map((c) =>
      c.symbol.kind === 'set' ? c.symbol.symbolId : '',
    );
    expect(new Set(ids).size).toBe(3);
  });

  it('refuses to leave a step unresolved with fewer than 3 different symbols', async () => {
    const tiny = await smallCorpus(
      [
        concept('meal.soup', { 'nl-BE': label('Soep') }),
        concept('meal.drink', { 'nl-BE': label('Drinken') }),
      ],
      [
        symbol('soup', ['meal.soup'], { 'nl-BE': ['Soep'] }),
        symbol('cup', ['meal.drink'], { 'nl-BE': ['beker'] }),
      ],
    );
    const r = await retrieverFor(tiny, config({ confidenceThreshold: 1 }));
    await expect(r.match({ label: 'soepje', locale: 'nl-BE' }, CTX)).rejects.toThrow(
      NotEnoughCandidatesError,
    );
  });

  it('refuses an empty or blank label', async () => {
    for (const text of ['', '   ', ' \n']) {
      await expect(retriever.match({ label: text, locale: 'nl-BE' }, CTX)).rejects.toThrow(
        EmptyLabelError,
      );
    }
  });

  it('refuses a context for another set', async () => {
    await expect(
      retriever.match({ label: 'jas', locale: 'nl-BE' }, { ...CTX, setId: 'other' }),
    ).rejects.toThrow(/set/);
  });
});

describe('match() with symbol memory', () => {
  const remembered = {
    kind: 'set' as const,
    setId: 'test-set',
    setVersion: '1.0.0',
    symbolId: 'coat',
  };

  function memoryOf(source: 'child' | 'account' | undefined) {
    const lookups: unknown[] = [];
    const memory: SymbolMemory = {
      async lookup(query) {
        lookups.push(query);
        return source ? { symbol: remembered, source } : undefined;
      },
    };
    return { memory, lookups };
  }

  it('returns the child memory first, with confidence 1', async () => {
    const { memory, lookups } = memoryOf('child');
    const r = await retrieverFor(await dutchCorpus(), config(), memory);
    const result = await r.match(
      { label: 'Tanden poetsen', locale: 'nl-BE', conceptHint: 'hygiene.brush-teeth' },
      CTX,
    );
    expect(result).toEqual({
      conceptId: 'hygiene.brush-teeth',
      symbol: remembered,
      match: { method: 'child-memory', confidence: 1 },
      signal: 'memory',
    });
    expect(lookups).toEqual([
      {
        childId: CTX.childId,
        accountId: CTX.accountId,
        conceptId: 'hygiene.brush-teeth',
        set: { setId: 'test-set', setVersion: '1.0.0' },
      },
    ]);
    expect((await validatesAsStep(result)).ok).toBe(true);
  });

  it('returns the account default as account-default', async () => {
    const { memory } = memoryOf('account');
    const r = await retrieverFor(await dutchCorpus(), config(), memory);
    const result = await r.match(
      { label: 'x', locale: 'nl-BE', conceptHint: 'dressing.coat-on' },
      CTX,
    );
    expect(result.match).toEqual({ method: 'account-default', confidence: 1 });
  });

  it('falls through to hybrid retrieval when memory has nothing or no concept hint is given', async () => {
    const empty = memoryOf(undefined);
    const r1 = await retrieverFor(await dutchCorpus(), config(), empty.memory);
    const result = await r1.match(
      { label: 'Tanden poetsen', locale: 'nl-BE', conceptHint: 'hygiene.brush-teeth' },
      CTX,
    );
    expect(result.match.method).toBe('hybrid-retrieval');

    const full = memoryOf('child');
    const r2 = await retrieverFor(await dutchCorpus(), config(), full.memory);
    expect((await r2.match({ label: 'Tanden poetsen', locale: 'nl-BE' }, CTX)).match.method).toBe(
      'hybrid-retrieval',
    );
    expect(full.lookups).toEqual([]);
  });
});
