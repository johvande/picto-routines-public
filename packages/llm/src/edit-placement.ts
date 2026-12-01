import type { SchemaIssue } from '@picto/schema';
import type { PatchOp } from './edit-patch.js';

// edit-patch@1.1.0 (move phrasing, 2 Nov 2026 demo dry run issue 4): the model names where a
// step goes the way the parent says it ("voor", "na", "als eerste", "als laatste", "naar
// boven", "naar onder", "op plaats 3"), and this code turns it into the `afterStepId` of
// routine-patch 1.0.0. A 7B model picks the named step well but often fails to work out
// which step comes in front of it, so the counting is done here, with the ops applied in
// order. Ops that already use `afterStepId` (edit-patch@1.0.0) pass through unchanged.

export type Place =
  | { after: string }
  | { before: string }
  | { at: 'first' | 'last' }
  | { shift: 'up' | 'down' }
  | { position: number };

type AddOp = Extract<PatchOp, { op: 'add' }>;
type MoveOp = Extract<PatchOp, { op: 'move' }>;

/** A model op: a patch 1.0.0 op, or an add or move with a `place` instead of `afterStepId`. */
export type PlacedOp =
  | PatchOp
  | (Omit<AddOp, 'afterStepId'> & { place: Place })
  | (Omit<MoveOp, 'afterStepId'> & { place: Place });

const stepIssue = (path: string): SchemaIssue => ({
  path,
  keyword: 'step-id',
  message: 'unknown step ID',
});

/**
 * The slot (0 = first) a place points at in `list`, the routine without the step being
 * placed; `from` is where a moved step was before it was taken out.
 */
function slot(
  place: Place,
  list: readonly string[],
  self: string,
  from: number | undefined,
  at: string,
): number | SchemaIssue {
  if ('after' in place || 'before' in place) {
    const key = 'after' in place ? 'after' : 'before';
    const ref = 'after' in place ? place.after : place.before;
    const i = list.indexOf(ref);
    if (ref === self || i === -1) return stepIssue(`${at}/place/${key}`);
    return key === 'after' ? i + 1 : i;
  }
  if ('at' in place) return place.at === 'first' ? 0 : list.length;
  if ('shift' in place) {
    if (from === undefined) {
      return { path: `${at}/place`, keyword: 'place', message: 'an added step cannot shift' };
    }
    return place.shift === 'up' ? Math.max(from - 1, 0) : Math.min(from + 1, list.length);
  }
  return Math.min(Math.max(Math.trunc(place.position) - 1, 0), list.length);
}

export function resolvePlacements(
  stepIds: readonly string[],
  ops: readonly PlacedOp[],
): { ok: true; ops: PatchOp[] } | { ok: false; issues: SchemaIssue[] } {
  const list = [...stepIds];
  const out: PatchOp[] = [];
  const issues: SchemaIssue[] = [];
  ops.forEach((op, i) => {
    const at = `/ops/${i}`;
    if (op.op === 'add') {
      const id = op.step.id;
      if (!('place' in op)) {
        out.push(op);
        const after = op.afterStepId === null ? 0 : list.indexOf(op.afterStepId) + 1;
        list.splice(after, 0, id);
        return;
      }
      const s = slot(op.place, list, id, undefined, at);
      if (typeof s !== 'number') return void issues.push(s);
      out.push({ op: 'add', afterStepId: s === 0 ? null : (list[s - 1] as string), step: op.step });
      list.splice(s, 0, id);
      return;
    }
    if (op.op === 'move') {
      const from = list.indexOf(op.stepId);
      if (!('place' in op)) {
        out.push(op);
        if (from !== -1 && op.afterStepId !== op.stepId) {
          list.splice(from, 1);
          list.splice(op.afterStepId === null ? 0 : list.indexOf(op.afterStepId) + 1, 0, op.stepId);
        }
        return;
      }
      if (from === -1) return void issues.push(stepIssue(`${at}/stepId`));
      const rest = list.filter((id) => id !== op.stepId);
      const s = slot(op.place, rest, op.stepId, from, at);
      if (typeof s !== 'number') return void issues.push(s);
      out.push({
        op: 'move',
        stepId: op.stepId,
        afterStepId: s === 0 ? null : (rest[s - 1] as string),
      });
      rest.splice(s, 0, op.stepId);
      list.splice(0, list.length, ...rest);
      return;
    }
    out.push(op);
    if (op.op === 'remove') {
      const j = list.indexOf(op.stepId);
      if (j !== -1) list.splice(j, 1);
    }
  });
  return issues.length > 0 ? { ok: false, issues } : { ok: true, ops: out };
}
