import { describe, expect, it } from 'vitest';
import { IDLE, routineDiff, visiblePatchState } from './patch-flow';
import type { Draft, DraftStep, Proposal } from './routines-api';

// S-30: the change a patch makes, as the page lists it before the parent applies it.

const step = (id: string, label: string, extra: Partial<DraftStep> = {}): DraftStep => ({
  id,
  conceptId: `c.${id}`,
  label,
  time: null,
  symbol: { kind: 'set', setId: 't', setVersion: '1', symbolId: id },
  method: 'hybrid-retrieval',
  candidates: [],
  flagged: false,
  doneBox: false,
  locationCopy: false,
  ...extra,
});

const draft = (steps: DraftStep[], version = 1): Draft => ({
  id: 'r1',
  version,
  title: 'Na school',
  titleFlagged: false,
  locale: 'nl-BE',
  steps,
  symbols: {},
  photos: {},
  layout: null,
  routine: {},
});

const base = [step('s1', 'Naar huis'), step('s2', 'Vieruurtje'), step('s3', 'Huiswerk')];

describe('routineDiff', () => {
  it('is empty when nothing changes', () => {
    expect(routineDiff(draft(base), draft(base))).toEqual([]);
  });

  it('lists an added step', () => {
    const swim = step('s4', 'Zwemles', { time: '17:00' });
    const after = [base[0]!, base[1]!, swim, base[2]!];
    expect(routineDiff(draft(base), draft(after))).toEqual([{ kind: 'added', step: swim }]);
  });

  it('lists a removed step', () => {
    expect(routineDiff(draft(base), draft([base[0]!, base[2]!]))).toEqual([
      { kind: 'removed', step: base[1] },
    ]);
  });

  it('lists only the step that moved, not the ones it passed', () => {
    const after = [base[2]!, base[0]!, base[1]!];
    expect(routineDiff(draft(base), draft(after))).toEqual([{ kind: 'moved', step: base[2] }]);
  });

  it('lists a new name, a new or removed time and a new picture of one step', () => {
    const before = [step('s1', 'Fiets', { time: '08:00' })];
    const after = [
      step('s1', 'Met de bus', {
        conceptId: 'travel.bus',
        symbol: { kind: 'set', setId: 't', setVersion: '1', symbolId: 'bus' },
      }),
    ];
    expect(routineDiff(draft(before), draft(after))).toEqual([
      { kind: 'renamed', before: before[0], after: after[0] },
      { kind: 'time', step: after[0], time: null },
      { kind: 'picture', step: after[0] },
    ]);
    const timed = [step('s1', 'Fiets', { time: '08:30' })];
    expect(routineDiff(draft(before), draft(timed))).toEqual([
      { kind: 'time', step: timed[0], time: '08:30' },
    ]);
  });
});

describe('visiblePatchState', () => {
  const proposal = {
    baseVersion: 1,
    patch: {},
    proposalId: 'p1',
    after: draft(base),
  } as Proposal;
  const proposed = {
    key: 'c1/r1',
    state: { status: 'proposed' as const, proposal, diff: [], applying: false },
  };

  it('keeps a proposal made on the version on screen', () => {
    expect(visiblePatchState(proposed, 'c1/r1', 1)).toBe(proposed.state);
  });

  it('shows a conflict when a hand edit saved while the model worked', () => {
    expect(visiblePatchState(proposed, 'c1/r1', 2)).toEqual({ status: 'error', error: 'conflict' });
  });

  it('ignores a proposal for another routine', () => {
    expect(visiblePatchState(proposed, 'c1/other', 1)).toBe(IDLE);
  });
});
