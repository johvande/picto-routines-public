// Edit by instruction (S-30, LLM-08): the parent types what should change, the API answers a
// patch and the routine as it would be, and the page lists the change before anything is
// stored (ADR-0018). Apply stores it as the next version; cancel drops it. The instruction
// stays in the text field only: it is not kept in state, storage or logs.
import type { Draft, DraftStep, PatchError, Proposal } from './routines-api';

export type DiffEntry =
  | { kind: 'added'; step: DraftStep }
  | { kind: 'removed'; step: DraftStep }
  | { kind: 'moved'; step: DraftStep }
  | { kind: 'renamed'; before: DraftStep; after: DraftStep }
  /** A new time, or null when the time goes. */
  | { kind: 'time'; step: DraftStep; time: string | null }
  | { kind: 'picture'; step: DraftStep };

export type PatchState =
  | { status: 'idle' }
  | { status: 'busy' }
  | { status: 'proposed'; proposal: Proposal; diff: DiffEntry[]; applying: boolean }
  | { status: 'applied'; version: number }
  | { status: 'error'; error: PatchError };

export const IDLE: PatchState = { status: 'idle' };

/**
 * The patch panel for the routine on screen. A proposal made on an older version (a hand
 * edit saved while the model worked) is shown as a conflict, not dropped silently.
 */
export function visiblePatchState(
  patch: { key: string; state: PatchState } | undefined,
  routineKey: string | undefined,
  version: number | undefined,
): PatchState {
  const state = patch && patch.key === routineKey ? patch.state : IDLE;
  if (
    state.status === 'proposed' &&
    !state.applying &&
    version !== undefined &&
    version !== state.proposal.baseVersion
  ) {
    return { status: 'error', error: 'conflict' };
  }
  return state;
}

/** Indexes of the longest increasing run of `values`: the steps that kept their order. */
function keptOrder(values: number[]): Set<number> {
  const length = values.map(() => 1);
  const previous = values.map(() => -1);
  for (let i = 0; i < values.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      if ((values[j] ?? 0) < (values[i] ?? 0) && (length[j] ?? 0) + 1 > (length[i] ?? 0)) {
        length[i] = (length[j] ?? 0) + 1;
        previous[i] = j;
      }
    }
  }
  const kept = new Set<number>();
  let at = length.indexOf(Math.max(0, ...length));
  while (at !== -1) {
    kept.add(at);
    at = previous[at] ?? -1;
  }
  return kept;
}

const samePicture = (a: DraftStep, b: DraftStep) =>
  a.conceptId === b.conceptId && JSON.stringify(a.symbol) === JSON.stringify(b.symbol);

/**
 * What changes from `before` to `after`, in the order of the new routine, removed steps last.
 * A move lists only the steps that left the order the others kept, not every step it passed.
 */
export function routineDiff(before: Draft, after: Draft): DiffEntry[] {
  const old = new Map(before.steps.map((s, i) => [s.id, { step: s, index: i }]));
  const common = after.steps.filter((s) => old.has(s.id));
  const kept = keptOrder(common.map((s) => old.get(s.id)?.index ?? 0));
  const moved = new Set(common.filter((_, i) => !kept.has(i)).map((s) => s.id));

  const entries: DiffEntry[] = [];
  for (const step of after.steps) {
    const was = old.get(step.id)?.step;
    if (!was) {
      entries.push({ kind: 'added', step });
      continue;
    }
    if (moved.has(step.id)) entries.push({ kind: 'moved', step });
    if (was.label !== step.label) entries.push({ kind: 'renamed', before: was, after: step });
    if (was.time !== step.time) entries.push({ kind: 'time', step, time: step.time });
    if (!samePicture(was, step)) entries.push({ kind: 'picture', step });
  }
  const remaining = new Set(after.steps.map((s) => s.id));
  for (const step of before.steps) {
    if (!remaining.has(step.id)) entries.push({ kind: 'removed', step });
  }
  return entries;
}
