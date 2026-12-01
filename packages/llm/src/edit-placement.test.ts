import { describe, expect, it } from 'vitest';
import { resolvePlacements, type PlacedOp } from './edit-placement.js';

// edit-patch@1.1.0: the model says where a step goes in the parent's words (before, after,
// first, last, one up or down, position N) and code turns that into patch 1.0.0 afterStepId
// (issue 4 of the 2 Nov demo dry run: "voor" and "als laatste" moved the wrong step).

const IDS = ['s1', 's2', 's3', 's4', 's5'];
const move = (stepId: string, place: unknown) => ({ op: 'move', stepId, place }) as PlacedOp;
const add = (id: string, place: unknown) =>
  ({
    op: 'add',
    place,
    step: { id, conceptId: 'hygiene.wash-hands', label: 'Handen wassen' },
  }) as PlacedOp;
const ok = (ops: PlacedOp[]) => {
  const result = resolvePlacements(IDS, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.ops;
};

describe('resolvePlacements', () => {
  it('"voor": before a step is after the one in front of it', () => {
    expect(ok([move('s4', { before: 's2' })])).toEqual([
      { op: 'move', stepId: 's4', afterStepId: 's1' },
    ]);
  });

  it('"voor" the first step moves it first', () => {
    expect(ok([move('s3', { before: 's1' })])).toEqual([
      { op: 'move', stepId: 's3', afterStepId: null },
    ]);
  });

  it('"voor" the step right after it: counted without the moved step', () => {
    // s1 s2 s3 s4 s5, move s3 before s4 = no change; move s4 before s3 = after s2.
    expect(ok([move('s3', { before: 's4' })])).toEqual([
      { op: 'move', stepId: 's3', afterStepId: 's2' },
    ]);
    expect(ok([move('s4', { before: 's3' })])).toEqual([
      { op: 'move', stepId: 's4', afterStepId: 's2' },
    ]);
  });

  it('"na" keeps after as given', () => {
    expect(ok([move('s1', { after: 's3' })])).toEqual([
      { op: 'move', stepId: 's1', afterStepId: 's3' },
    ]);
  });

  it('"als eerste" and "als laatste"', () => {
    expect(ok([move('s4', { at: 'first' })])).toEqual([
      { op: 'move', stepId: 's4', afterStepId: null },
    ]);
    expect(ok([move('s2', { at: 'last' })])).toEqual([
      { op: 'move', stepId: 's2', afterStepId: 's5' },
    ]);
    // The last step itself: after the one that is last once it is taken out.
    expect(ok([move('s5', { at: 'last' })])).toEqual([
      { op: 'move', stepId: 's5', afterStepId: 's4' },
    ]);
  });

  it('"naar boven" and "naar onder" shift one place, and stop at the ends', () => {
    expect(ok([move('s3', { shift: 'up' })])).toEqual([
      { op: 'move', stepId: 's3', afterStepId: 's1' },
    ]);
    expect(ok([move('s2', { shift: 'up' })])).toEqual([
      { op: 'move', stepId: 's2', afterStepId: null },
    ]);
    expect(ok([move('s1', { shift: 'up' })])).toEqual([
      { op: 'move', stepId: 's1', afterStepId: null },
    ]);
    expect(ok([move('s3', { shift: 'down' })])).toEqual([
      { op: 'move', stepId: 's3', afterStepId: 's4' },
    ]);
    expect(ok([move('s5', { shift: 'down' })])).toEqual([
      { op: 'move', stepId: 's5', afterStepId: 's4' },
    ]);
  });

  it('"plaats N" is the step\'s place after the change, clamped to the list', () => {
    expect(ok([move('s4', { position: 2 })])).toEqual([
      { op: 'move', stepId: 's4', afterStepId: 's1' },
    ]);
    expect(ok([move('s1', { position: 1 })])).toEqual([
      { op: 'move', stepId: 's1', afterStepId: null },
    ]);
    // 8 is in the schema (1..40) but past the end of five steps.
    expect(ok([move('s1', { position: 8 })])).toEqual([
      { op: 'move', stepId: 's1', afterStepId: 's5' },
    ]);
  });

  it('adds use the same places and count earlier ops', () => {
    expect(ok([add('s6', { before: 's1' })])).toEqual([
      { op: 'add', afterStepId: null, step: expect.objectContaining({ id: 's6' }) },
    ]);
    expect(ok([add('s6', { at: 'last' })])).toEqual([
      { op: 'add', afterStepId: 's5', step: expect.objectContaining({ id: 's6' }) },
    ]);
    expect(
      ok([{ op: 'remove', stepId: 's5' }, add('s6', { at: 'last' }), add('s7', { before: 's6' })]),
    ).toEqual([
      { op: 'remove', stepId: 's5' },
      { op: 'add', afterStepId: 's4', step: expect.objectContaining({ id: 's6' }) },
      { op: 'add', afterStepId: 's4', step: expect.objectContaining({ id: 's7' }) },
    ]);
    expect(ok([add('s6', { position: 3 })])).toEqual([
      { op: 'add', afterStepId: 's2', step: expect.objectContaining({ id: 's6' }) },
    ]);
  });

  it('passes patch 1.0.0 ops through unchanged', () => {
    const ops = [
      { op: 'move', stepId: 's2', afterStepId: 's4' },
      { op: 'update', stepId: 's1', fields: { time: '07:00' } },
    ] as PlacedOp[];
    expect(ok(ops)).toEqual(ops);
  });

  it('refuses unknown steps, a step placed next to itself and a shifted add, by path only', () => {
    const result = resolvePlacements(IDS, [
      move('s2', { before: 's9' }),
      move('s3', { after: 's3' }),
      add('s6', { shift: 'up' }),
      move('s9', { at: 'first' }),
    ]);
    expect(result).toEqual({
      ok: false,
      issues: [
        { path: '/ops/0/place/before', keyword: 'step-id', message: 'unknown step ID' },
        { path: '/ops/1/place/after', keyword: 'step-id', message: 'unknown step ID' },
        { path: '/ops/2/place', keyword: 'place', message: 'an added step cannot shift' },
        { path: '/ops/3/stepId', keyword: 'step-id', message: 'unknown step ID' },
      ],
    });
  });
});
