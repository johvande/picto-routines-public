import type { RoutineEditPatch } from '@picto/schema';
import { describe, expect, it } from 'vitest';
import type { RoutinePatcher } from './edit-patch.js';
import { createRoutinePatches } from './routine-patches.js';
import { createFakeStepMatcher } from './testing/fake-step-matcher.js';

// S-30: the API's patch port. propose() is the model's patch plus the label check on the
// labels it writes; resolve() asks retrieval for the picture of an added step or of a step
// whose concept changed, with that concept as hint (PIC-04, never the model, LLM-01).

const patch: RoutineEditPatch = {
  schemaVersion: '1.0.0',
  baseRoutineId: '0b6f2a7e-3c1d-4f8a-9b2e-5d4c3a2b1f01',
  ops: [
    {
      op: 'add',
      afterStepId: 's1',
      step: { id: 's4', conceptId: 'sport.swimming-lesson', label: 'Klote zwemmen' },
    },
    { op: 'update', stepId: 's2', fields: { label: 'Diagnose' } },
    { op: 'update', stepId: 's3', fields: { label: 'Huiswerk' } },
  ],
};

const fakePatcher = (calls: unknown[]): RoutinePatcher => ({
  async propose(ctx, input) {
    calls.push({ ctx, input });
    return {
      patch,
      provenance: {
        promptId: 'edit-patch@1.0.0',
        modelProvider: 'self-hosted',
        modelId: 'm',
        leftEu: false,
        attempts: 1,
      },
    };
  },
});

describe('createRoutinePatches', () => {
  it('proposes the patch for the session account and flags new labels', async () => {
    const calls: unknown[] = [];
    const patches = createRoutinePatches({
      patcher: fakePatcher(calls),
      matcher: createFakeStepMatcher(),
      setId: 'test-set',
    });
    const routine = { id: patch.baseRoutineId, title: 'Na school', steps: [] };
    const out = await patches.propose({
      userId: 'acct-1',
      childId: 'child-1',
      locale: 'nl-BE',
      routine,
      instruction: 'zwemmen',
    });
    expect(out.patch).toBe(patch);
    expect(calls).toEqual([
      { ctx: { userId: 'acct-1', locale: 'nl-BE' }, input: { routine, instruction: 'zwemmen' } },
    ]);
    expect(out.labelFlags.map((f) => f.target === 'step' && f.stepId)).toEqual(['s4', 's2']);
  });

  it('resolves pictures through retrieval with the step concept as hint', async () => {
    const matcher = createFakeStepMatcher();
    const patches = createRoutinePatches({
      patcher: fakePatcher([]),
      matcher,
      setId: 'test-set',
    });
    const resolved = await patches.resolve({
      userId: 'acct-1',
      childId: 'child-1',
      locale: 'nl-BE',
      steps: [{ id: 's4', conceptId: 'sport.swimming-lesson', label: 'Zwemles' }],
    });
    expect(matcher.calls).toEqual([
      [
        { label: 'Zwemles', locale: 'nl-BE', conceptHint: 'sport.swimming-lesson' },
        { childId: 'child-1', accountId: 'acct-1', setId: 'test-set' },
      ],
    ]);
    expect(resolved).toEqual([
      {
        id: 's4',
        conceptId: 'sport.swimming-lesson',
        conceptFromHint: true,
        symbol: {
          kind: 'set',
          setId: 'test-set',
          setVersion: '1.0.0',
          symbolId: 'fx-sport.swimming-lesson',
        },
        match: { method: 'hybrid-retrieval', confidence: 0.9 },
      },
    ]);
  });

  it('keeps the hint as concept of an unresolved step', async () => {
    const patches = createRoutinePatches({
      patcher: fakePatcher([]),
      matcher: {
        match: async () => ({
          conceptId: 'daily.wait',
          symbol: { kind: 'unresolved' },
          match: { method: 'hybrid-retrieval', confidence: 0.2 },
        }),
      },
      setId: 'test-set',
    });
    const [step] = await patches.resolve({
      userId: 'a',
      childId: 'c',
      locale: 'nl-BE',
      steps: [{ id: 's4', conceptId: 'sport.swimming-lesson', label: 'Zwemles' }],
    });
    expect(step).toMatchObject({ conceptId: 'sport.swimming-lesson', conceptFromHint: true });
  });

  it('takes the retrieved concept, not marked as hint, when retrieval resolves another one', async () => {
    const patches = createRoutinePatches({
      patcher: fakePatcher([]),
      matcher: {
        match: async () => ({
          conceptId: 'sport.swimming',
          symbol: { kind: 'set', setId: 'test-set', setVersion: '1.0.0', symbolId: 'x' },
          match: { method: 'child-memory', confidence: 1 },
        }),
      },
      setId: 'test-set',
    });
    const [step] = await patches.resolve({
      userId: 'a',
      childId: 'c',
      locale: 'nl-BE',
      steps: [{ id: 's4', conceptId: 'sport.swimming-lesson', label: 'Zwemles' }],
    });
    expect(step).toMatchObject({ conceptId: 'sport.swimming', conceptFromHint: false });
  });
});
