import { describe, expect, it } from 'vitest';
import { EditRefusedError, type StoredRoutine } from './edits.js';
import {
  applyPatch,
  createProposalStore,
  parsePatch,
  patchDigest,
  stepsToResolve,
  type ResolvedStepPort,
  type RoutinePatch,
} from './patches.js';

// S-30: a patch from edit by instruction (LLM-08) applied to the stored routine. Untouched
// steps must stay byte-identical (ADR-0018): the same object, serialised the same.

const ROUTINE_ID = '0b6f2a7e-3c1d-4f8a-9b2e-5d4c3a2b1f01';
const NOW = new Date('2026-11-02T10:00:00.000Z');
const PROV = {
  promptId: 'edit-patch@1.0.0',
  modelProvider: 'self-hosted',
  modelId: 'dev-model',
  leftEu: false,
};

const doc = (): StoredRoutine => ({
  schemaVersion: '1.1.0',
  id: ROUTINE_ID,
  childId: 'c0ffee00-0000-4000-8000-000000000001',
  title: 'Na school',
  locale: 'nl-BE',
  steps: [
    {
      id: 's1',
      conceptId: 'travel.go-home',
      conceptFromHint: true,
      label: 'Naar huis',
      symbol: { kind: 'set', setId: 'test-set', setVersion: '1.0.0', symbolId: 'home' },
      match: { method: 'hybrid-retrieval', confidence: 0.91 },
      locationCopy: true,
    },
    {
      id: 's2',
      conceptId: 'meal.snack',
      label: 'Vieruurtje',
      symbol: { kind: 'photo', photoId: '2b1f6a7e-3c1d-4f8a-9b2e-5d4c3a2b1f01' },
      match: { method: 'parent-photo', confidence: 1 },
      time: '16:00',
      notes: 'eigen notitie',
    },
    {
      id: 's3',
      conceptId: 'school.homework',
      label: 'Huiswerk',
      symbol: { kind: 'unresolved' },
      match: {
        method: 'hybrid-retrieval',
        confidence: 0.4,
        candidates: [
          {
            conceptId: 'school.homework',
            symbol: { kind: 'set', setId: 'a', setVersion: '1', symbolId: 'x' },
            score: 0.4,
          },
          {
            conceptId: 'school.reading',
            symbol: { kind: 'set', setId: 'a', setVersion: '1', symbolId: 'y' },
            score: 0.3,
          },
          {
            conceptId: 'school.writing',
            symbol: { kind: 'set', setId: 'a', setVersion: '1', symbolId: 'z' },
            score: 0.2,
          },
        ],
      },
      doneBox: true,
    },
  ],
  layout: { template: 'vertical-strip', paper: { size: 'A4', orientation: 'portrait' } },
  updatedAt: '2026-11-01T10:00:00.000Z',
});

const swim: ResolvedStepPort = {
  id: 's4',
  conceptId: 'sport.swimming-lesson',
  conceptFromHint: true,
  symbol: { kind: 'set', setId: 'test-set', setVersion: '1.0.0', symbolId: 'swim' },
  match: { method: 'hybrid-retrieval', confidence: 0.9 },
};

const patch = (ops: RoutinePatch['ops']): RoutinePatch => ({
  schemaVersion: '1.0.0',
  baseRoutineId: ROUTINE_ID,
  ops,
});

const addSwim = {
  op: 'add',
  afterStepId: 's2',
  step: { id: 's4', conceptId: 'sport.swimming-lesson', label: 'Zwemles', time: '17:00' },
} as const;

const serialised = (r: StoredRoutine) => new Map(r.steps.map((s) => [s.id, JSON.stringify(s)]));

describe('applyPatch', () => {
  it('keeps untouched steps byte-identical for every op kind', () => {
    const cases: { ops: RoutinePatch['ops']; resolved: ResolvedStepPort[]; touched: string[] }[] = [
      { ops: [addSwim], resolved: [swim], touched: ['s4'] },
      { ops: [{ op: 'remove', stepId: 's2' }], resolved: [], touched: ['s2'] },
      { ops: [{ op: 'move', stepId: 's3', afterStepId: null }], resolved: [], touched: [] },
      {
        ops: [{ op: 'update', stepId: 's1', fields: { label: 'Naar huis wandelen' } }],
        resolved: [],
        touched: ['s1'],
      },
    ];
    for (const { ops, resolved, touched } of cases) {
      const before = doc();
      const beforeText = serialised(before);
      const after = applyPatch(before, patch(ops), resolved, PROV, NOW);
      for (const [id, text] of serialised(after)) {
        if (touched.includes(id)) continue;
        expect({ id, text }).toEqual({ id, text: beforeText.get(id) });
      }
      // The stored document is not changed in place.
      expect(serialised(before)).toEqual(beforeText);
    }
  });

  it('adds a step with the picture retrieval found, after the named step', () => {
    const after = applyPatch(doc(), patch([addSwim]), [swim], PROV, NOW);
    expect(after.steps.map((s) => s.id)).toEqual(['s1', 's2', 's4', 's3']);
    expect(after.steps[2]).toEqual({
      id: 's4',
      conceptId: 'sport.swimming-lesson',
      conceptFromHint: true,
      label: 'Zwemles',
      symbol: swim.symbol,
      match: swim.match,
      time: '17:00',
    });
    expect(after.updatedAt).toBe(NOW.toISOString());
    expect(after.title).toBe('Na school');
  });

  it('gives a step whose concept changes a new picture and keeps its other fields', () => {
    const bus: ResolvedStepPort = {
      id: 's1',
      conceptId: 'travel.bus',
      conceptFromHint: false,
      symbol: { kind: 'set', setId: 'test-set', setVersion: '1.0.0', symbolId: 'bus' },
      match: { method: 'child-memory', confidence: 1 },
    };
    const after = applyPatch(
      doc(),
      patch([
        { op: 'update', stepId: 's1', fields: { conceptId: 'travel.bus', label: 'Met de bus' } },
      ]),
      [bus],
      PROV,
      NOW,
    );
    expect(after.steps[0]).toEqual({
      id: 's1',
      conceptId: 'travel.bus',
      label: 'Met de bus',
      symbol: bus.symbol,
      match: bus.match,
      locationCopy: true,
    });
  });

  it('clears a time with null and keeps the photo and notes of the step', () => {
    const after = applyPatch(
      doc(),
      patch([{ op: 'update', stepId: 's2', fields: { time: null } }]),
      [],
      PROV,
      NOW,
    );
    const { time, ...rest } = doc().steps[1] ?? { time: undefined };
    expect(time).toBe('16:00');
    expect(after.steps[1]).toEqual(rest);
  });

  it('applies ops in order, so a later op can name a step an earlier add made', () => {
    const after = applyPatch(
      doc(),
      patch([addSwim, { op: 'move', stepId: 's4', afterStepId: null }]),
      [swim],
      PROV,
      NOW,
    );
    expect(after.steps.map((s) => s.id)).toEqual(['s4', 's1', 's2', 's3']);
  });

  it.each([
    ['step-not-found', [{ op: 'remove', stepId: 's9' }]],
    [
      'step-not-found',
      [
        { op: 'remove', stepId: 's2' },
        { op: 'update', stepId: 's2', fields: { label: 'X' } },
      ],
    ],
    ['step-not-found', [{ op: 'move', stepId: 's1', afterStepId: 's1' }]],
    ['step-not-found', [{ ...addSwim, afterStepId: 's9' }]],
    ['step-id-in-use', [{ ...addSwim, step: { ...addSwim.step, id: 's1' } }]],
    [
      'last-step',
      [
        { op: 'remove', stepId: 's1' },
        { op: 'remove', stepId: 's2' },
        { op: 'remove', stepId: 's3' },
      ],
    ],
  ] as [string, RoutinePatch['ops']][])('refuses %s', (code, ops) => {
    const error = (() => {
      try {
        applyPatch(doc(), patch(ops), [swim], PROV, NOW);
      } catch (e) {
        return e;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(EditRefusedError);
    expect((error as EditRefusedError).code).toBe(code);
  });

  it('refuses a patch made for another routine', () => {
    const other = { ...patch([addSwim]), baseRoutineId: '1b6f2a7e-3c1d-4f8a-9b2e-5d4c3a2b1f01' };
    expect(() => applyPatch(doc(), other, [swim], PROV, NOW)).toThrow(
      expect.objectContaining({ code: 'patch-mismatch' }),
    );
  });

  it('refuses a 41st step', () => {
    const big = doc();
    big.steps = Array.from({ length: 40 }, (_, i) => ({ ...big.steps[0]!, id: `s${i + 1}` }));
    const add = { ...addSwim, afterStepId: 's1', step: { ...addSwim.step, id: 's41' } };
    expect(() => applyPatch(big, patch([add]), [{ ...swim, id: 's41' }], PROV, NOW)).toThrow(
      expect.objectContaining({ code: 'too-many-steps' }),
    );
  });
});

describe('proposal store', () => {
  const expected = {
    accountId: 'a',
    childId: 'c',
    routineId: ROUTINE_ID,
    baseVersion: 2,
    digest: 'd',
  };
  const record = { ...expected, provenance: PROV };

  it('finds a record by ID only when every field matches, until it expires or is removed', () => {
    let clock = 0;
    const store = createProposalStore({ maxAgeMs: 1000, now: () => clock });
    const id = store.put(record);
    expect(store.find(id, expected)).toEqual(record);
    expect(store.find(id, { ...expected, accountId: 'b' })).toBeUndefined();
    expect(store.find(id, { ...expected, digest: 'other' })).toBeUndefined();
    expect(store.find(id, { ...expected, baseVersion: 3 })).toBeUndefined();
    store.remove(id);
    expect(store.find(id, expected)).toBeUndefined();
    const late = store.put(record);
    clock = 1001;
    expect(store.find(late, expected)).toBeUndefined();
  });

  it('keeps at most maxEntries, dropping the oldest', () => {
    const store = createProposalStore({ maxEntries: 1 });
    const first = store.put(record);
    const second = store.put(record);
    expect(store.find(first, expected)).toBeUndefined();
    expect(store.find(second, expected)).toEqual(record);
  });

  it('forgets every record of a deleted account and keeps the others (S-33)', () => {
    const store = createProposalStore();
    const mine = store.put(record);
    const other = store.put({ ...record, accountId: 'b' });
    store.purgeAccount('a');
    expect(store.find(mine, expected)).toBeUndefined();
    expect(store.find(other, { ...expected, accountId: 'b' })).toEqual({
      ...record,
      accountId: 'b',
    });
  });

  it('digests the same patch the same, and another patch differently', () => {
    const same = parsePatch(JSON.parse(JSON.stringify(patch([addSwim]))));
    if (!same) throw new Error('not parsed');
    expect(patchDigest(same)).toBe(patchDigest(patch([addSwim])));
    expect(patchDigest(patch([{ op: 'remove', stepId: 's1' }]))).not.toBe(patchDigest(same));
  });
});

describe('stepsToResolve', () => {
  it('needs no picture for a step whose concept the patch sets back to the stored one', () => {
    const steps = stepsToResolve(
      doc(),
      patch([
        { op: 'update', stepId: 's1', fields: { conceptId: 'travel.bus' } },
        { op: 'update', stepId: 's1', fields: { conceptId: 'travel.go-home' } },
      ]),
    );
    expect(steps).toEqual([]);
  });

  it('lists added steps and steps whose concept changes, with their final label', () => {
    const steps = stepsToResolve(
      doc(),
      patch([
        addSwim,
        { op: 'update', stepId: 's4', fields: { label: 'Zwemmen' } },
        { op: 'update', stepId: 's1', fields: { conceptId: 'travel.bus' } },
        { op: 'update', stepId: 's3', fields: { conceptId: 'school.homework', label: 'Taken' } },
      ]),
    );
    expect(steps).toEqual([
      { id: 's4', conceptId: 'sport.swimming-lesson', label: 'Zwemmen' },
      { id: 's1', conceptId: 'travel.bus', label: 'Naar huis' },
    ]);
  });
});

describe('parsePatch', () => {
  it('takes a 1.0.0 patch and normalises labels to NFC', () => {
    const parsed = parsePatch({
      schemaVersion: '1.0.0',
      baseRoutineId: ROUTINE_ID,
      ops: [{ op: 'update', stepId: 's1', fields: { label: ' Café ', time: null } }, addSwim],
    });
    expect(parsed?.ops[0]).toEqual({
      op: 'update',
      stepId: 's1',
      fields: { label: 'Café', time: null },
    });
  });

  it.each([
    ['an old version', { schemaVersion: '0.1.0' }],
    ['a symbol on an added step', { ops: [{ ...addSwim, step: { ...addSwim.step, symbol: {} } }] }],
    ['an empty update', { ops: [{ op: 'update', stepId: 's1', fields: {} }] }],
    ['a notes update', { ops: [{ op: 'update', stepId: 's1', fields: { notes: 'x' } }] }],
    ['no ops', { ops: [] }],
    ['21 ops', { ops: Array.from({ length: 21 }, () => ({ op: 'remove', stepId: 's1' })) }],
    ['a bad time', { ops: [{ op: 'update', stepId: 's1', fields: { time: '25:00' } }] }],
    ['a bad concept', { ops: [{ op: 'update', stepId: 's1', fields: { conceptId: 'Zwemmen' } }] }],
    ['a control character', { ops: [{ op: 'update', stepId: 's1', fields: { label: 'a‮b' } }] }],
    ['an extra key', { extra: true }],
    [
      'a model-supplied conceptFromHint',
      { ops: [{ ...addSwim, step: { ...addSwim.step, conceptFromHint: true } }] },
    ],
  ])('refuses %s', (_name, change) => {
    const raw = { schemaVersion: '1.0.0', baseRoutineId: ROUTINE_ID, ops: [addSwim], ...change };
    expect(parsePatch(raw)).toBeUndefined();
  });
});
