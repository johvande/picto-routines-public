// Edit by instruction (S-30, LLM-08, ADR-0018): a patch (routine-patch.schema.json 1.0.0) of
// add, remove, move and update operations on step IDs, applied in order to the stored routine.
// Steps no op names stay the same objects, so they serialise byte-identical in the new
// version. The model never picks a picture (LLM-01): an added step, or a step whose concept
// the patch changes, gets the picture retrieval found for it (`resolved`). Pure functions: no
// I/O, no logging. parsePatch checks a patch with the shared routine-patch schema validator of
// @picto/schema, plus the API's own label and concept ID rules (open question S33-6). The
// proposal store also forgets a deleted account's records (S-33).
import { createHash, randomUUID } from 'node:crypto';
import {
  ROUTINE_PATCH_SCHEMA_VERSION,
  validateRoutinePatch,
  type RoutineEditPatch,
} from '@picto/schema';
import {
  EditRefusedError,
  MAX_STEPS,
  isConceptId,
  isObject,
  normaliseLabel,
  type StoredRoutine,
  type StoredStep,
} from './edits.js';

/** routine-patch.schema.json `schemaVersion`. */
export const PATCH_SCHEMA_VERSION = ROUTINE_PATCH_SCHEMA_VERSION;

export interface PatchStep {
  id: string;
  conceptId: string;
  label: string;
  time?: string;
  durationMinutes?: number;
}

export interface PatchFields {
  label?: string;
  conceptId?: string;
  /** null removes the time. */
  time?: string | null;
  /** null removes the duration. */
  durationMinutes?: number | null;
}

export type PatchOp =
  | { op: 'add'; afterStepId: string | null; step: PatchStep }
  | { op: 'remove'; stepId: string }
  | { op: 'move'; stepId: string; afterStepId: string | null }
  | { op: 'update'; stepId: string; fields: PatchFields };

export interface RoutinePatch {
  schemaVersion: RoutineEditPatch['schemaVersion'];
  baseRoutineId: string;
  ops: PatchOp[];
}

/**
 * The picture retrieval found for a step (`RoutinePatches.resolve` in packages/llm), by
 * shape: symbol and match are stored as retrieval answered them (routine.schema.json).
 */
export interface ResolvedStepPort {
  id: string;
  conceptId: string;
  conceptFromHint: boolean;
  symbol: { kind: string } & Record<string, unknown>;
  match: object;
}

/** Where a patch came from: the edit-patch prompt, the model and whether it left the EU. */
export interface PatchProvenance {
  promptId: string;
  modelProvider: string;
  modelId: string;
  leftEu: boolean;
}

/** What the server proposed: IDs, a digest of the patch and its provenance. No text. */
export interface ProposalRecord {
  accountId: string;
  childId: string;
  routineId: string;
  baseVersion: number;
  /** SHA-256 of the parsed patch (patchDigest), so apply stores only what was proposed. */
  digest: string;
  provenance: PatchProvenance;
}

/**
 * Proposals the server made, for the apply that follows (S-30). Apply needs the model's
 * provenance (prompt, model, leftEu, PRV-04), which the page cannot be trusted to send back,
 * and must store only a patch the model made and the harness checked. In memory, per process,
 * like the harness cache (S12-5); entries expire and hold no parent text.
 */
export interface ProposalStore {
  /** Keeps the record; answers its random ID. */
  put(record: ProposalRecord): string;
  /** The record when the ID is known, not expired and matches every field of `expected`. */
  find(id: string, expected: Omit<ProposalRecord, 'provenance'>): ProposalRecord | undefined;
  /** Forgets a used proposal. */
  remove(id: string): void;
  /** Forgets every proposal of the account (account deletion, S-33). */
  purgeAccount(accountId: string): void;
}

/** Claude's values (open question S30-11). */
export const PROPOSAL_MAX_AGE_MS = 30 * 60 * 1000;
export const PROPOSAL_MAX_ENTRIES = 10_000;

export function createProposalStore(
  options: { maxAgeMs?: number; maxEntries?: number; now?: () => number } = {},
): ProposalStore {
  const maxAgeMs = options.maxAgeMs ?? PROPOSAL_MAX_AGE_MS;
  const maxEntries = options.maxEntries ?? PROPOSAL_MAX_ENTRIES;
  const now = options.now ?? (() => Date.now());
  // Insertion order is age order, so the first key is the oldest.
  const records = new Map<string, { at: number; record: ProposalRecord }>();
  return {
    put(record) {
      const id = randomUUID();
      records.set(id, { at: now(), record });
      while (records.size > maxEntries) {
        const oldest = records.keys().next();
        if (oldest.done) break;
        records.delete(oldest.value);
      }
      return id;
    },
    find(id, expected) {
      const found = records.get(id);
      if (!found) return undefined;
      if (now() - found.at > maxAgeMs) {
        records.delete(id);
        return undefined;
      }
      const { record } = found;
      const same =
        record.accountId === expected.accountId &&
        record.childId === expected.childId &&
        record.routineId === expected.routineId &&
        record.baseVersion === expected.baseVersion &&
        record.digest === expected.digest;
      return same ? record : undefined;
    },
    remove(id) {
      records.delete(id);
    },
    purgeAccount(accountId) {
      for (const [id, { record }] of records) {
        if (record.accountId === accountId) records.delete(id);
      }
    },
  };
}

/** SHA-256 of a parsed patch; parsePatch builds every object in a fixed key order. */
export function patchDigest(patch: RoutinePatch): string {
  return createHash('sha256').update(JSON.stringify(patch)).digest('hex');
}

/**
 * The provenance of a version a patch made: an edit by instruction with the edit prompt and
 * its model. Other fields (the retrieval index version) stay; `leftEu` stays true once any
 * version of the routine left the EU, since the new version holds that content too (PRV-04).
 */
function editProvenance(before: unknown, patch: PatchProvenance): Record<string, unknown> {
  const old = isObject(before) ? before : {};
  return {
    ...old,
    inputMode: 'edit-instruction',
    promptId: patch.promptId,
    modelProvider: patch.modelProvider,
    modelId: patch.modelId,
    leftEu: old['leftEu'] === true || patch.leftEu,
  };
}

/** A label in NFC and trimmed, so the schema's length limit counts what normaliseLabel keeps. */
const prepareLabel = (label: unknown) =>
  typeof label === 'string' ? label.normalize('NFC').trim() : label;

/** A copy of the patch with its labels prepared; every other value as given. */
function withPreparedLabels(raw: unknown): unknown {
  if (!isObject(raw) || !Array.isArray(raw['ops'])) return raw;
  const ops = (raw['ops'] as unknown[]).map((op) => {
    if (!isObject(op)) return op;
    const { step, fields } = op;
    return {
      ...op,
      ...(isObject(step) &&
        'label' in step && { step: { ...step, label: prepareLabel(step['label']) } }),
      ...(isObject(fields) &&
        'label' in fields && { fields: { ...fields, label: prepareLabel(fields['label']) } }),
    };
  });
  return { ...raw, ops };
}

/**
 * The API's rules on top of the schema: labels pass normaliseLabel (no control or format
 * characters, not blank), concept IDs are at most 200 characters, and a field set to undefined is
 * refused (the schema skips it). Objects are built in a fixed key order for patchDigest; update
 * fields keep the input's order.
 */
function toOp(op: RoutineEditPatch['ops'][number]): PatchOp | undefined {
  switch (op.op) {
    case 'add': {
      const { id, conceptId, time, durationMinutes } = op.step;
      const label = normaliseLabel(op.step.label);
      if (!label || !isConceptId(conceptId)) return undefined;
      const step: PatchStep = {
        id,
        conceptId,
        label,
        ...(time !== undefined && { time }),
        ...(durationMinutes !== undefined && { durationMinutes }),
      };
      return { op: 'add', afterStepId: op.afterStepId, step };
    }
    case 'remove':
      return { op: 'remove', stepId: op.stepId };
    case 'move':
      return { op: 'move', stepId: op.stepId, afterStepId: op.afterStepId };
    case 'update': {
      const fields: PatchFields = { ...op.fields };
      if (Object.values(fields).includes(undefined)) return undefined;
      if (fields.label !== undefined) {
        const label = normaliseLabel(fields.label);
        if (!label) return undefined;
        fields.label = label;
      }
      if (fields.conceptId !== undefined && !isConceptId(fields.conceptId)) return undefined;
      return { op: 'update', stepId: op.stepId, fields };
    }
  }
}

/** A routine-patch 1.0.0 document with labels in NFC, or undefined when it is anything else. */
export function parsePatch(raw: unknown): RoutinePatch | undefined {
  const checked = validateRoutinePatch(withPreparedLabels(raw));
  if (!checked.ok) return undefined;
  const { schemaVersion, baseRoutineId, ops } = checked.value;
  const parsed: PatchOp[] = [];
  for (const op of ops) {
    const one = toOp(op);
    if (!one) return undefined;
    parsed.push(one);
  }
  return { schemaVersion, baseRoutineId, ops: parsed };
}

/**
 * The steps after the patch, in order, without pictures for new or re-conceptualised steps
 * yet, and the IDs of those steps. Throws EditRefusedError like applyEdit.
 */
function patchSteps(
  doc: StoredRoutine,
  patch: RoutinePatch,
): { steps: StoredStep[]; needPicture: Set<string> } {
  if (patch.baseRoutineId !== doc.id) throw new EditRefusedError('patch-mismatch');
  const steps = [...doc.steps];
  const used = new Set(steps.map((s) => s.id));
  const needPicture = new Set<string>();
  const indexOf = (id: string) => {
    const at = steps.findIndex((s) => s.id === id);
    if (at === -1) throw new EditRefusedError('step-not-found');
    return at;
  };
  /** Where a step goes: first for null, else right after the named step. */
  const slotAfter = (id: string | null) => (id === null ? 0 : indexOf(id) + 1);

  for (const op of patch.ops) {
    switch (op.op) {
      case 'add': {
        const at = slotAfter(op.afterStepId);
        if (used.has(op.step.id)) throw new EditRefusedError('step-id-in-use');
        if (steps.length >= MAX_STEPS) throw new EditRefusedError('too-many-steps');
        used.add(op.step.id);
        needPicture.add(op.step.id);
        steps.splice(at, 0, {
          id: op.step.id,
          conceptId: op.step.conceptId,
          label: op.step.label,
          symbol: { kind: 'unresolved' },
          ...(op.step.time !== undefined && { time: op.step.time }),
          ...(op.step.durationMinutes !== undefined && {
            durationMinutes: op.step.durationMinutes,
          }),
        });
        break;
      }
      case 'remove': {
        const at = indexOf(op.stepId);
        if (steps.length === 1) throw new EditRefusedError('last-step');
        steps.splice(at, 1);
        needPicture.delete(op.stepId);
        break;
      }
      case 'move': {
        if (op.afterStepId === op.stepId) throw new EditRefusedError('step-not-found');
        const [moved] = steps.splice(indexOf(op.stepId), 1);
        if (!moved) throw new EditRefusedError('step-not-found');
        steps.splice(slotAfter(op.afterStepId), 0, moved);
        break;
      }
      case 'update': {
        const at = indexOf(op.stepId);
        const current = steps[at];
        if (!current) throw new EditRefusedError('step-not-found');
        const next: StoredStep = { ...current };
        const { label, conceptId, time, durationMinutes } = op.fields;
        if (label !== undefined) next.label = label;
        if (conceptId !== undefined && conceptId !== current.conceptId) {
          next.conceptId = conceptId;
          // Back to the stored concept: the stored picture fits again (the symbol was never
          // replaced here). An added step always needs one.
          const stored = doc.steps.find((s) => s.id === op.stepId);
          if (stored?.conceptId === conceptId) needPicture.delete(op.stepId);
          else needPicture.add(op.stepId);
        }
        if (time === null) delete next.time;
        else if (time !== undefined) next.time = time;
        if (durationMinutes === null) delete next['durationMinutes'];
        else if (durationMinutes !== undefined) next['durationMinutes'] = durationMinutes;
        steps[at] = next;
        break;
      }
    }
  }
  return { steps, needPicture };
}

/**
 * The steps retrieval must find a picture for: added steps and steps whose concept the patch
 * changes, with their concept and label after the whole patch, in the order the ops name them.
 */
export function stepsToResolve(
  doc: StoredRoutine,
  patch: RoutinePatch,
): { id: string; conceptId: string; label: string }[] {
  const { steps, needPicture } = patchSteps(doc, patch);
  return [...needPicture].flatMap((id) => {
    const step = steps.find((s) => s.id === id);
    return step ? [{ id, conceptId: step.conceptId, label: step.label }] : [];
  });
}

/**
 * The document after the patch, as a new object (the given one is not changed), with
 * `updatedAt` set to `now`. `resolved` holds the picture of every step stepsToResolve listed.
 * Throws EditRefusedError for an unknown step, a used step ID, the last step's removal, a 41st
 * step or a patch for another routine.
 */
export function applyPatch(
  doc: StoredRoutine,
  patch: RoutinePatch,
  resolved: readonly ResolvedStepPort[],
  provenance: PatchProvenance,
  now: Date,
): StoredRoutine {
  const { steps, needPicture } = patchSteps(doc, patch);
  const pictures = new Map(resolved.map((r) => [r.id, r]));
  const next = steps.map((step) => {
    if (!needPicture.has(step.id)) return step;
    const found = pictures.get(step.id);
    if (!found) throw new Error('A patched step has no picture');
    // The step's other fields (time, notes, done box, location copy) stay as they are.
    const patched: StoredStep = {
      ...step,
      conceptId: found.conceptId,
      symbol: found.symbol,
      match: found.match as StoredStep['match'],
    };
    // Like assembleRoutine: only a step whose concept is the hint carries the flag (S23b-0).
    if (found.conceptFromHint) patched.conceptFromHint = true;
    else delete patched.conceptFromHint;
    return patched;
  });
  return {
    ...doc,
    steps: next,
    provenance: editProvenance(doc['provenance'], provenance),
    updatedAt: now.toISOString(),
  };
}
