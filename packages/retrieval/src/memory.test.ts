// Per-child symbol memory and account default (S-10, PIC-04, PIC-06): child memory first,
// then the account default, then hybrid retrieval. Memory is keyed on concept ID (ADR-0026,
// ADR-0029), so it survives a new version of the set and a swap to another set: there the
// concept is looked up again, through the one symbol of the active set mapped to it. Uses
// the set the test profile enables, imported as several versions, plus swap sets
// (testing/memory-sets.ts).
import { MemorySymbolEmbeddingStore } from '@picto/symbols';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseRetrievalConfig } from './config.js';
import { buildKeywordIndex } from './keyword.js';
import { createRetriever } from './match.js';
import {
  SymbolNotForConceptError,
  UnknownSymbolError,
  createSymbolMemory,
  type SymbolChoiceStore,
  type SymbolMemoryLogEvent,
  type SymbolMemoryService,
} from './memory.js';
import { createFakeEmbedder } from './testing/fake-embedder.js';
import { memorySets, type MemorySets } from './testing/memory-sets.js';
import { ChildNotOwnedError, MemorySymbolChoiceStore } from './testing/symbol-choices.js';
import { buildVectorIndex, openVectorIndex } from './vector.js';

const PARENT = 'u-parent-1';
const OTHER_PARENT = 'u-parent-2';
const CHILD = '00000000-0000-4000-8000-000000000001';
const SIBLING = '00000000-0000-4000-8000-000000000002';
const OTHER_CHILD = '00000000-0000-4000-8000-000000000003';

const config = parseRetrievalConfig({
  status: 'placeholder',
  hybrid: { keywordWeight: 0.6, vectorWeight: 0.4 },
  confidenceThreshold: 0.7,
  candidatePool: 20,
  embedding: { queryPrefix: '', documentPrefix: '' },
});

function setup(sets: MemorySets, wrap: (s: SymbolChoiceStore) => SymbolChoiceStore = (s) => s) {
  const store = new MemorySymbolChoiceStore();
  store.addChild(PARENT, CHILD);
  store.addChild(PARENT, SIBLING);
  store.addChild(OTHER_PARENT, OTHER_CHILD);
  const events: SymbolMemoryLogEvent[] = [];
  const memory = createSymbolMemory({
    store: wrap(store),
    symbols: sets.library,
    log: (e) => events.push(e),
  });
  return { store, memory, events };
}

const ref = (set: { setId: string; setVersion: string }, symbolId: string) => ({
  ...set,
  symbolId,
});

const lookup = (
  memory: SymbolMemoryService,
  set: { setId: string; setVersion: string },
  conceptId: string,
  childId = CHILD,
  accountId = PARENT,
) => memory.lookup({ childId, accountId, conceptId, set });

describe('symbol memory', () => {
  let v: MemorySets;
  beforeAll(async () => {
    v = await memorySets();
  });

  it('remember() stores the child choice and no account default', async () => {
    const { store, memory } = setup(v);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.kept),
    });
    expect(store.rows()).toEqual({
      child: [
        {
          accountId: PARENT,
          childId: CHILD,
          conceptId: v.concept,
          setId: v.v1.setId,
          symbolId: v.kept,
        },
      ],
      account: [],
    });
    expect(await lookup(memory, v.v1, v.concept)).toEqual({
      symbol: { kind: 'set', ...ref(v.v1, v.kept) },
      source: 'child',
    });
    expect(await lookup(memory, v.v1, v.concept, SIBLING)).toBeUndefined();
  });

  it('stores the account default only when the parent marks it', async () => {
    const { store, memory } = setup(v);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.dropped),
      markAccountDefault: true,
    });
    expect(store.rows().account).toEqual([
      { accountId: PARENT, conceptId: v.concept, setId: v.v1.setId, symbolId: v.dropped },
    ]);
    expect(await lookup(memory, v.v1, v.concept, SIBLING)).toEqual({
      symbol: { kind: 'set', ...ref(v.v1, v.dropped) },
      source: 'account',
    });
  });

  it('remember() with markAccountDefault writes both rows in one store call (one atomic step)', async () => {
    const calls: string[] = [];
    const { store, memory } = setup(v, (s) => ({
      findChoices: (key) => s.findChoices(key),
      saveChildChoice: (c) => (calls.push('saveChildChoice'), s.saveChildChoice(c)),
      saveAccountDefault: (c) => (calls.push('saveAccountDefault'), s.saveAccountDefault(c)),
      saveChildChoiceAndAccountDefault: (c) => (
        calls.push('saveChildChoiceAndAccountDefault'),
        s.saveChildChoiceAndAccountDefault(c)
      ),
    }));
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.kept),
      markAccountDefault: true,
    });
    expect(calls).toEqual(['saveChildChoiceAndAccountDefault']);
    expect(store.rows().child.map((r) => r.symbolId)).toEqual([v.kept]);
    expect(store.rows().account.map((r) => r.symbolId)).toEqual([v.kept]);
  });

  it("the in-memory store writes neither row when the child is not the parent's", async () => {
    const { store } = setup(v);
    await expect(
      store.saveChildChoiceAndAccountDefault({
        accountId: PARENT,
        childId: OTHER_CHILD,
        conceptId: v.concept,
        setId: v.v1.setId,
        symbolId: v.kept,
      }),
    ).rejects.toBeInstanceOf(ChildNotOwnedError);
    expect(store.rows()).toEqual({ child: [], account: [] });
  });

  it('setAccountDefault() stores a default without a child choice', async () => {
    const { store, memory } = setup(v);
    await memory.setAccountDefault({
      accountId: PARENT,
      conceptId: v.concept,
      symbol: ref(v.v1, v.kept),
    });
    expect(store.rows().child).toEqual([]);
    expect((await lookup(memory, v.v1, v.concept))?.source).toBe('account');
  });

  it('remembering again replaces the earlier choice', async () => {
    const { store, memory } = setup(v);
    const base = { accountId: PARENT, childId: CHILD, conceptId: v.concept };
    await memory.remember({ ...base, symbol: ref(v.v1, v.kept) });
    await memory.remember({ ...base, symbol: ref(v.v1, v.dropped) });
    expect(store.rows().child.map((r) => r.symbolId)).toEqual([v.dropped]);
  });

  it('child memory wins over the account default', async () => {
    const { memory } = setup(v);
    await memory.setAccountDefault({
      accountId: PARENT,
      conceptId: v.concept,
      symbol: ref(v.v1, v.dropped),
    });
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.kept),
    });
    expect(await lookup(memory, v.v1, v.concept)).toEqual({
      symbol: { kind: 'set', ...ref(v.v1, v.kept) },
      source: 'child',
    });
  });

  it('survives a set version change: a v1 choice answers in v2 with the v2 ref', async () => {
    const { memory } = setup(v);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.kept),
    });
    expect(await lookup(memory, v.v2, v.concept)).toEqual({
      symbol: { kind: 'set', ...ref(v.v2, v.kept) },
      source: 'child',
    });
  });

  it('skips a child choice whose symbol is gone in the active version and uses the account default', async () => {
    const { memory, events } = setup(v);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.dropped),
    });
    await memory.setAccountDefault({
      accountId: PARENT,
      conceptId: v.concept,
      symbol: ref(v.v1, v.kept),
    });
    events.length = 0;
    expect(await lookup(memory, v.v2, v.concept)).toEqual({
      symbol: { kind: 'set', ...ref(v.v2, v.kept) },
      source: 'account',
    });
    expect(events).toEqual([
      {
        event: 'symbol-memory',
        setId: v.v2.setId,
        setVersion: v.v2.setVersion,
        outcome: 'account',
        skipped: [{ level: 'child', reason: 'symbol-not-in-version' }],
      },
    ]);
  });

  it('skips a symbol that is still in the version but no longer maps to the concept', async () => {
    const { memory, events } = setup(v);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.kept),
      markAccountDefault: true,
    });
    expect(await v.library.get(ref(v.v3, v.kept))).toMatchObject({ symbolId: v.kept });
    events.length = 0;
    expect(await lookup(memory, v.v3, v.concept)).toBeUndefined();
    expect(events).toEqual([
      {
        event: 'symbol-memory',
        setId: v.v3.setId,
        setVersion: v.v3.setVersion,
        outcome: 'none',
        skipped: [
          { level: 'child', reason: 'symbol-not-in-version' },
          { level: 'account', reason: 'symbol-not-in-version' },
        ],
      },
    ]);
  });

  it('skips both levels when neither symbol is in the active version, without an error', async () => {
    const { memory, events } = setup(v);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.dropped),
      markAccountDefault: true,
    });
    events.length = 0;
    expect(await lookup(memory, v.v2, v.concept)).toBeUndefined();
    expect(events).toEqual([
      {
        event: 'symbol-memory',
        setId: v.v2.setId,
        setVersion: v.v2.setVersion,
        outcome: 'none',
        skipped: [
          { level: 'child', reason: 'symbol-not-in-version' },
          { level: 'account', reason: 'symbol-not-in-version' },
        ],
      },
    ]);
  });

  it('logs IDs only: no concept ID, child ID, account ID or label', async () => {
    const { memory, events } = setup(v);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.kept),
      markAccountDefault: true,
    });
    await lookup(memory, v.v1, v.concept);
    await lookup(memory, v.v2, v.concept, SIBLING);
    await lookup(memory, v.swapSingle, v.concept);
    await lookup(memory, v.swapSeveral, v.concept);
    await lookup(memory, v.swapNone, v.concept);
    expect(events.length).toBe(5);
    const text = JSON.stringify(events);
    for (const secret of [v.concept, CHILD, SIBLING, PARENT]) expect(text).not.toContain(secret);
  });

  // ADR-0084 (S23-9): a parent's swap to a picture of another concept is remembered for the
  // step's concept, so the correction sticks the next time that concept is parsed.
  it('remembers a symbol of another concept for the child and answers it from child memory', async () => {
    const { store, memory } = setup(v);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.unrelated),
    });
    expect(store.rows().child.map((r) => [r.conceptId, r.symbolId])).toEqual([
      [v.concept, v.unrelated],
    ]);
    expect(await lookup(memory, v.v1, v.concept)).toEqual({
      symbol: { kind: 'set', ...ref(v.v1, v.unrelated) },
      source: 'child',
    });
  });

  it('refuses to remember an unknown symbol, and stores nothing', async () => {
    const { store, memory } = setup(v);
    const base = { accountId: PARENT, childId: CHILD, conceptId: v.concept };
    await expect(
      memory.remember({ ...base, symbol: ref(v.v1, 'no-such-symbol') }),
    ).rejects.toBeInstanceOf(UnknownSymbolError);
    // `dropped` is not in v2.
    await expect(memory.remember({ ...base, symbol: ref(v.v2, v.dropped) })).rejects.toBeInstanceOf(
      UnknownSymbolError,
    );
    await expect(
      memory.remember({
        ...base,
        symbol: { setId: 'no-such-set', setVersion: '1.0.0', symbolId: v.kept },
      }),
    ).rejects.toBeInstanceOf(UnknownSymbolError);
    expect(store.rows()).toEqual({ child: [], account: [] });
  });

  it('keeps the concept check for account defaults, also through markAccountDefault', async () => {
    const { store, memory } = setup(v);
    await expect(
      memory.remember({
        accountId: PARENT,
        childId: CHILD,
        conceptId: v.concept,
        symbol: ref(v.v1, v.unrelated),
        markAccountDefault: true,
      }),
    ).rejects.toBeInstanceOf(SymbolNotForConceptError);
    await expect(
      memory.setAccountDefault({
        accountId: PARENT,
        conceptId: v.concept,
        symbol: ref(v.v1, v.unrelated),
      }),
    ).rejects.toBeInstanceOf(SymbolNotForConceptError);
    expect(store.rows()).toEqual({ child: [], account: [] });
  });

  it('check() refuses like remember() and writes nothing', async () => {
    const calls: string[] = [];
    const { memory } = setup(v, (s) => ({
      findChoices: (key) => (calls.push('findChoices'), s.findChoices(key)),
      saveChildChoice: (c) => (calls.push('saveChildChoice'), s.saveChildChoice(c)),
      saveAccountDefault: (c) => (calls.push('saveAccountDefault'), s.saveAccountDefault(c)),
      saveChildChoiceAndAccountDefault: (c) => (
        calls.push('saveChildChoiceAndAccountDefault'),
        s.saveChildChoiceAndAccountDefault(c)
      ),
    }));
    await memory.check({ conceptId: v.concept, symbol: ref(v.v1, v.unrelated) });
    await memory.check({
      conceptId: v.concept,
      symbol: ref(v.v1, v.kept),
      markAccountDefault: true,
    });
    await expect(
      memory.check({ conceptId: v.concept, symbol: ref(v.v1, 'no-such-symbol') }),
    ).rejects.toBeInstanceOf(UnknownSymbolError);
    await expect(
      memory.check({
        conceptId: v.concept,
        symbol: ref(v.v1, v.unrelated),
        markAccountDefault: true,
      }),
    ).rejects.toBeInstanceOf(SymbolNotForConceptError);
    expect(calls).toEqual([]);
  });

  it('skips a cross-concept child entry whose symbol is gone from the active version', async () => {
    const { memory, events } = setup(v);
    // The entry is for `otherConcept`; its picture `dropped` maps to `concept` only.
    const [otherConcept] = await v.library.conceptsFor(ref(v.v1, v.unrelated));
    if (otherConcept === undefined || otherConcept === v.concept) throw new Error('test set');
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: otherConcept,
      symbol: ref(v.v1, v.dropped),
    });
    expect((await lookup(memory, v.v1, otherConcept))?.symbol).toEqual({
      kind: 'set',
      ...ref(v.v1, v.dropped),
    });
    events.length = 0;
    expect(await lookup(memory, v.v2, otherConcept)).toBeUndefined();
    expect(events[0]?.skipped).toEqual([{ level: 'child', reason: 'symbol-not-in-version' }]);
  });

  // The service passes the store's refusal through; the real ownership checks are tested on
  // the API stores (symbol-choices.test.ts, pg-symbol-choices.test.ts).
  it("passes the store's refusal of another parent's child through, and reads nothing", async () => {
    const { store, memory } = setup(v);
    await expect(
      memory.remember({
        accountId: PARENT,
        childId: OTHER_CHILD,
        conceptId: v.concept,
        symbol: ref(v.v1, v.kept),
      }),
    ).rejects.toBeInstanceOf(ChildNotOwnedError);
    expect(store.rows().child).toEqual([]);

    await memory.remember({
      accountId: OTHER_PARENT,
      childId: OTHER_CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.kept),
      markAccountDefault: true,
    });
    expect(await lookup(memory, v.v1, v.concept, OTHER_CHILD, PARENT)).toBeUndefined();
    expect(await lookup(memory, v.v1, v.concept, CHILD, PARENT)).toBeUndefined();
  });
});

// Set swaps (ADR-0026, ADR-0029, symbol-set-spec.md section 1): a choice made in set A is
// kept as (set A, symbol). In another active set the concept is looked up again; exactly one
// mapped symbol answers, none or several fall through to the next level.
describe('symbol memory across a set swap', () => {
  let v: MemorySets;
  beforeAll(async () => {
    v = await memorySets();
  });

  const levels = [
    {
      level: 'child' as const,
      choose: (memory: SymbolMemoryService, symbol: ReturnType<typeof ref>) =>
        memory.remember({ accountId: PARENT, childId: CHILD, conceptId: v.concept, symbol }),
      childId: CHILD,
    },
    {
      level: 'account' as const,
      choose: (memory: SymbolMemoryService, symbol: ReturnType<typeof ref>) =>
        memory.setAccountDefault({ accountId: PARENT, conceptId: v.concept, symbol }),
      // A sibling has no own choice, so the account default answers.
      childId: SIBLING,
    },
  ];

  describe.each(levels)('$level level', ({ level, choose, childId }) => {
    it('a choice made in set A answers in set B through the single symbol mapped to the concept', async () => {
      const { memory, events } = setup(v);
      await choose(memory, ref(v.v1, v.dropped));
      events.length = 0;
      expect(await lookup(memory, v.swapSingle, v.concept, childId)).toEqual({
        symbol: { kind: 'set', ...ref(v.swapSingle, v.single) },
        source: level,
      });
      expect(events).toEqual([
        {
          event: 'symbol-memory',
          setId: v.swapSingle.setId,
          setVersion: v.swapSingle.setVersion,
          outcome: level,
          skipped: [],
        },
      ]);
    });

    it('falls through when set B maps several symbols to the concept', async () => {
      const { memory, events } = setup(v);
      await choose(memory, ref(v.v1, v.dropped));
      events.length = 0;
      expect(await lookup(memory, v.swapSeveral, v.concept, childId)).toBeUndefined();
      expect(events).toEqual([
        {
          event: 'symbol-memory',
          setId: v.swapSeveral.setId,
          setVersion: v.swapSeveral.setVersion,
          outcome: 'none',
          skipped: [{ level, reason: 'several-symbols-for-concept' }],
        },
      ]);
    });

    it('falls through when set B maps no symbol to the concept', async () => {
      const { memory, events } = setup(v);
      await choose(memory, ref(v.v1, v.dropped));
      events.length = 0;
      expect(await lookup(memory, v.swapNone, v.concept, childId)).toBeUndefined();
      expect(events).toEqual([
        {
          event: 'symbol-memory',
          setId: v.swapNone.setId,
          setVersion: v.swapNone.setVersion,
          outcome: 'none',
          skipped: [{ level, reason: 'no-symbol-for-concept' }],
        },
      ]);
    });

    it('swapping back to set A uses the stored symbol again', async () => {
      const { memory } = setup(v);
      // v1 maps two symbols to the concept, so only the stored one can answer here.
      await choose(memory, ref(v.v1, v.dropped));
      await lookup(memory, v.swapSingle, v.concept, childId);
      expect(await lookup(memory, v.v1, v.concept, childId)).toEqual({
        symbol: { kind: 'set', ...ref(v.v1, v.dropped) },
        source: level,
      });
    });
  });

  it('a child choice that cannot follow the swap falls through to the account default', async () => {
    const { memory, events } = setup(v);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.dropped),
    });
    await memory.setAccountDefault({
      accountId: PARENT,
      conceptId: v.concept,
      symbol: ref(v.swapSeveral, `b-${v.dropped}`),
    });
    events.length = 0;
    expect(await lookup(memory, v.swapSeveral, v.concept)).toEqual({
      symbol: { kind: 'set', ...ref(v.swapSeveral, `b-${v.dropped}`) },
      source: 'account',
    });
    expect(events[0]?.skipped).toEqual([{ level: 'child', reason: 'several-symbols-for-concept' }]);
  });

  it('remember() in a new set replaces the row for that concept (no history)', async () => {
    const { store, memory } = setup(v);
    const base = { accountId: PARENT, childId: CHILD, conceptId: v.concept };
    await memory.remember({ ...base, symbol: ref(v.v1, v.dropped), markAccountDefault: true });
    await memory.remember({
      ...base,
      symbol: ref(v.swapSeveral, `b-${v.kept}`),
      markAccountDefault: true,
    });
    expect(store.rows()).toEqual({
      child: [{ ...base, setId: v.swapSeveral.setId, symbolId: `b-${v.kept}` }],
      account: [
        {
          accountId: PARENT,
          conceptId: v.concept,
          setId: v.swapSeveral.setId,
          symbolId: `b-${v.kept}`,
        },
      ],
    });
    // Back in A the stored row is B's now; A maps two symbols, so nothing answers.
    expect(await lookup(memory, v.v1, v.concept)).toBeUndefined();
  });
});

describe('match() with symbol memory', () => {
  let v: MemorySets;
  beforeAll(async () => {
    v = await memorySets();
  });

  async function retriever(
    set: { setId: string; setVersion: string },
    memory: SymbolMemoryService,
  ) {
    const store = new MemorySymbolEmbeddingStore();
    const embedder = createFakeEmbedder();
    const args = { source: v.corpus.repo, store, embedder, set, config };
    await buildVectorIndex({ ...args, locales: ['nl-BE'] });
    return createRetriever({
      set,
      keyword: await buildKeywordIndex(v.corpus.repo, set),
      vectors: await openVectorIndex(args),
      config,
      memory,
    });
  }

  const ctx = (set: { setId: string }) => ({ childId: CHILD, accountId: PARENT, setId: set.setId });
  const step = (conceptHint: string) => ({ label: 'Tanden poetsen', locale: 'nl-BE', conceptHint });

  it('child memory, then account default, then hybrid retrieval', async () => {
    const { memory } = setup(v);
    const r = await retriever(v.v2, memory);

    expect((await r.match(step(v.concept), ctx(v.v2))).match.method).toBe('hybrid-retrieval');

    await memory.setAccountDefault({
      accountId: PARENT,
      conceptId: v.concept,
      symbol: ref(v.v2, v.kept),
    });
    const byDefault = await r.match(step(v.concept), ctx(v.v2));
    expect(byDefault.match).toEqual({ method: 'account-default', confidence: 1 });
    expect(byDefault.symbol).toEqual({ kind: 'set', ...ref(v.v2, v.kept) });

    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v2, v.kept),
    });
    const byChild = await r.match(step(v.concept), ctx(v.v2));
    expect(byChild.match).toEqual({ method: 'child-memory', confidence: 1 });
    expect(byChild.conceptId).toBe(v.concept);
  });

  it('falls through to hybrid retrieval when the remembered symbol left the set', async () => {
    const { memory } = setup(v);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.dropped),
      markAccountDefault: true,
    });
    const r = await retriever(v.v2, memory);
    const result = await r.match(step(v.concept), ctx(v.v2));
    expect(result.match.method).toBe('hybrid-retrieval');
    expect(result.signal).not.toBe('memory');
  });

  // PIC-04 order with an ADR-0084 entry: child memory answers before retrieval, with the
  // picture the parent chose for this concept even though it maps to another concept.
  it('answers a cross-concept child entry from child memory, before hybrid retrieval', async () => {
    const { memory } = setup(v);
    const r = await retriever(v.v2, memory);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v2, v.unrelated),
    });
    const result = await r.match(step(v.concept), ctx(v.v2));
    expect(result.match).toEqual({ method: 'child-memory', confidence: 1 });
    expect(result.conceptId).toBe(v.concept);
    expect(result.symbol).toEqual({ kind: 'set', ...ref(v.v2, v.unrelated) });
    // Another child of the parent still gets retrieval.
    const sibling = await r.match(step(v.concept), { ...ctx(v.v2), childId: SIBLING });
    expect(sibling.match.method).toBe('hybrid-retrieval');
  });

  it('answers from child memory after a swap to another set', async () => {
    const { memory } = setup(v);
    await memory.remember({
      accountId: PARENT,
      childId: CHILD,
      conceptId: v.concept,
      symbol: ref(v.v1, v.dropped),
    });
    const r = await retriever(v.swapSingle, memory);
    const result = await r.match(step(v.concept), ctx(v.swapSingle));
    expect(result.match).toEqual({ method: 'child-memory', confidence: 1 });
    expect(result.symbol).toEqual({ kind: 'set', ...ref(v.swapSingle, v.single) });
  });
});
