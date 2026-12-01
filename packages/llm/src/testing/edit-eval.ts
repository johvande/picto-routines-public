import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PatchOp } from '../edit-patch.js';

// Edit-by-instruction eval cases (S30-2, S-31 seed): a base routine, a Dutch instruction and the
// routine the parent expects after the patch. The cases are SYNTHETIC, written by us, never
// user data (PRV-06). Thresholds are not signed yet (S-31), so this module only scores.
//
// Metrics per case (llm-harness-spec section 7, ADR-0018 addendum):
// - valid: the patcher returned a patch (schema, step IDs, at most one retry).
// - outcome: the patched routine equals `expected` (order, labels, concepts, times).
// - exact: outcome holds with the smallest number of ops (one per named change).
// - untouched: no remove, move or update targets a step the instruction does not name.
// - new-step concept: an added step has the expected concept ID.

export const EDIT_CASES_DIR = join(import.meta.dirname, '..', '..', '..', '..', 'evals', 'edit');

export interface EvalStep {
  id: string;
  label: string;
  conceptId: string;
  time?: string;
}

/** A kept step by ID, a kept step with changed fields, or a new step by concept. */
export type ExpectedStep =
  | string
  | { id: string; label?: string; conceptId?: string; time?: string | null }
  | { new: string; time?: string };

export interface EditCase {
  id: string;
  category: 'move' | 'add' | 'remove' | 'rename' | 'swap' | 'time' | 'multi';
  phrasing?: string;
  routine: { title: string; steps: EvalStep[] };
  instruction: string;
  /** Steps the instruction names; ops on other steps break untouched-step precision. */
  named: string[];
  expected: ExpectedStep[];
  /** The smallest number of ops for the change; 1 when left out. */
  minOps?: number;
}

export interface CaseScore {
  id: string;
  category: EditCase['category'];
  phrasing: string | undefined;
  valid: boolean;
  outcome: boolean;
  exact: boolean;
  untouched: boolean;
  newSteps: number;
  newStepHits: number;
}

/** Reads `<set>.jsonl`: `cases` is the tuning set, `holdout` holds phrasings the prompt never saw. */
export async function readEditCases(locale = 'nl-BE', set = 'cases'): Promise<EditCase[]> {
  const text = await readFile(join(EDIT_CASES_DIR, locale, `${set}.jsonl`), 'utf8');
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as EditCase);
}

type Applied = EvalStep & { added?: true };

/** Patch 1.0.0 ops applied in order, like applyPatch in the API routines module. */
export function applyOps(steps: readonly EvalStep[], ops: readonly PatchOp[]): Applied[] {
  const out: Applied[] = steps.map((s) => ({ ...s }));
  const slotAfter = (id: string | null) => {
    if (id === null) return 0;
    const at = out.findIndex((s) => s.id === id);
    if (at === -1) throw new Error('unknown step');
    return at + 1;
  };
  for (const op of ops) {
    switch (op.op) {
      case 'add':
        out.splice(slotAfter(op.afterStepId), 0, {
          id: op.step.id,
          label: op.step.label,
          conceptId: op.step.conceptId,
          ...(op.step.time !== undefined && { time: op.step.time }),
          added: true,
        });
        break;
      case 'remove':
        out.splice(
          out.findIndex((s) => s.id === op.stepId),
          1,
        );
        break;
      case 'move': {
        const [moved] = out.splice(
          out.findIndex((s) => s.id === op.stepId),
          1,
        );
        if (moved) out.splice(slotAfter(op.afterStepId), 0, moved);
        break;
      }
      case 'update': {
        const step = out.find((s) => s.id === op.stepId);
        if (!step) throw new Error('unknown step');
        const { label, conceptId, time } = op.fields;
        if (label !== undefined) step.label = label;
        if (conceptId !== undefined) step.conceptId = conceptId;
        if (time === null) delete step.time;
        else if (time !== undefined) step.time = time;
        break;
      }
    }
  }
  return out;
}

const sameLabel = (a: string, b: string) =>
  a.trim().toLocaleLowerCase('nl') === b.trim().toLocaleLowerCase('nl');

function stepMatches(
  got: Applied,
  want: ExpectedStep,
  base: ReadonlyMap<string, EvalStep>,
): boolean {
  if (typeof want !== 'string' && 'new' in want) {
    return got.added === true && got.conceptId === want.new && got.time === want.time;
  }
  const id = typeof want === 'string' ? want : want.id;
  const original = base.get(id);
  if (got.added || got.id !== id || !original) return false;
  const fields: { label?: string; conceptId?: string; time?: string | null } =
    typeof want === 'string' ? {} : want;
  const label = fields.label ?? original.label;
  const conceptId = fields.conceptId ?? original.conceptId;
  const time = fields.time === undefined ? original.time : (fields.time ?? undefined);
  // A concept swap may bring its own label; any other step keeps its label exactly.
  const labelOk =
    fields.conceptId !== undefined && fields.label === undefined
      ? true
      : sameLabel(got.label, label);
  return labelOk && got.conceptId === conceptId && got.time === time;
}

export function scoreCase(c: EditCase, ops: readonly PatchOp[] | undefined): CaseScore {
  const newSteps = c.expected.filter((e) => typeof e !== 'string' && 'new' in e);
  const score: CaseScore = {
    id: c.id,
    category: c.category,
    phrasing: c.phrasing,
    valid: ops !== undefined,
    outcome: false,
    exact: false,
    untouched: false,
    newSteps: newSteps.length,
    newStepHits: 0,
  };
  if (ops === undefined) return score;
  const named = new Set(c.named);
  score.untouched = ops.every((op) => op.op === 'add' || named.has(op.stepId));
  const added = ops.flatMap((op) => (op.op === 'add' ? [op.step.conceptId] : []));
  score.newStepHits = newSteps.filter((e) => {
    const at = added.indexOf((e as { new: string }).new);
    if (at === -1) return false;
    added.splice(at, 1);
    return true;
  }).length;
  let result: Applied[];
  try {
    result = applyOps(c.routine.steps, ops);
  } catch {
    return score;
  }
  const base = new Map(c.routine.steps.map((s) => [s.id, s]));
  score.outcome =
    result.length === c.expected.length &&
    result.every((got, i) => stepMatches(got, c.expected[i] as ExpectedStep, base));
  score.exact = score.outcome && ops.length === (c.minOps ?? 1);
  return score;
}

export interface MetricRow {
  group: string;
  cases: number;
  valid: number;
  outcome: number;
  exact: number;
  untouched: number;
  newStepConcept: number | null;
}

function row(group: string, scores: readonly CaseScore[]): MetricRow {
  const n = scores.length;
  const rate = (pick: (s: CaseScore) => boolean) => scores.filter(pick).length / n;
  const newSteps = scores.reduce((sum, s) => sum + s.newSteps, 0);
  const hits = scores.reduce((sum, s) => sum + s.newStepHits, 0);
  return {
    group,
    cases: n,
    valid: rate((s) => s.valid),
    outcome: rate((s) => s.outcome),
    exact: rate((s) => s.exact),
    untouched: rate((s) => s.untouched),
    newStepConcept: newSteps === 0 ? null : hits / newSteps,
  };
}

/** One row per category, one per move phrasing and one for all cases. */
export function summarise(scores: readonly CaseScore[]): MetricRow[] {
  const groups = new Map<string, CaseScore[]>();
  for (const s of scores) {
    groups.set(s.category, [...(groups.get(s.category) ?? []), s]);
    if (s.category === 'move' && s.phrasing) {
      const key = `move:${s.phrasing}`;
      groups.set(key, [...(groups.get(key) ?? []), s]);
    }
  }
  return [...[...groups].map(([group, list]) => row(group, list)), row('all', scores)];
}

export function formatRows(rows: readonly MetricRow[]): string {
  const pct = (x: number | null) => (x === null ? '-' : `${Math.round(x * 100)}%`);
  const lines = ['| group | cases | valid | outcome | exact op | untouched | new-step concept |'];
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of rows) {
    lines.push(
      `| ${r.group} | ${r.cases} | ${pct(r.valid)} | ${pct(r.outcome)} | ${pct(r.exact)} | ${pct(r.untouched)} | ${pct(r.newStepConcept)} |`,
    );
  }
  return lines.join('\n');
}
