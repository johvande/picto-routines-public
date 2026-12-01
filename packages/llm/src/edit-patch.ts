import {
  ROUTINE_PATCH_SCHEMA_VERSION,
  createSchemaValidator,
  validateRoutinePatch,
  type RoutineEditPatch,
  type SchemaIssue,
  type ValidationResult,
} from '@picto/schema';
import type { ParseCache } from './cache.js';
import { dropUnaskedTimes } from './edit-guards.js';
import { resolvePlacements, type PlacedOp } from './edit-placement.js';
import { LlmInputError, LlmOutputInvalidError } from './errors.js';
import { loadPrompt, type LoadedPrompt } from './prompts.js';
import type { LlmRouter, RouteContext, RouteTarget } from './router.js';
import { runStage, type StageProvenance } from './stage.js';
import { localisedConceptList, type ConceptVocabulary } from './vocabulary.js';

// Edit by instruction (LLM-08, ADR-0018, llm-harness-spec section 7): prompt `edit-patch`
// gets the routine's steps (IDs, labels, concept IDs, times) and the parent's instruction and
// answers operations on step IDs. The harness checks them against the output schema with the
// closed vocabulary (LLM-09) and against the routine's step IDs, with one retry (LLM-04), and
// returns a routine-patch.schema.json document. The model never outputs a symbol (LLM-01).
// The instruction is never logged, never put in an error and never stored; only the cache
// holds the validated operations, per account, like parse output (LLM-07).

/** Longest instruction the harness sends to a model. Claude's value (open question S30-3). */
export const MAX_INSTRUCTION_CHARS = 1000;

/** routine.schema.json `steps.maxItems`. */
const MAX_STEPS = 40;

export type PatchOp = RoutineEditPatch['ops'][number];

/** The parts of the routine the prompt sees. Symbols, notes and match data are left out. */
export interface PatchBaseRoutine {
  id: string;
  title: string;
  steps: readonly { id: string; label: string; conceptId: string; time?: string }[];
}

export interface RoutinePatcher {
  /** `signal`: the caller's cancellation; no provider call is made after it aborts. */
  propose(
    ctx: RouteContext,
    input: { routine: PatchBaseRoutine; instruction: string; signal?: AbortSignal },
  ): Promise<{ patch: RoutineEditPatch; provenance: StageProvenance }>;
}

export interface RoutinePatcherOptions {
  router: LlmRouter;
  targets: (locale: string) => RouteTarget[];
  cache: ParseCache;
  seed: number;
  vocabulary: ConceptVocabulary;
  /** The prompt, or a loader; defaults to the active edit-patch version. */
  prompt?: LoadedPrompt | (() => Promise<LoadedPrompt>);
}

const issue = (path: string, message: string): SchemaIssue => ({
  path,
  keyword: 'step-id',
  message,
});

/**
 * Step ID checks the schema cannot make, with the ops applied in order: every step an op
 * names is in the routine at that point (or an earlier `add` made it), a new step's ID was
 * never used in the routine or the patch, a step does not move after itself, at least one
 * step stays and no add makes a 41st step. Same rules as applyPatch in the API routines module.
 * Issues carry paths only, never labels.
 */
export function checkPatchTargets(
  stepIds: readonly string[],
  ops: readonly PatchOp[],
): SchemaIssue[] {
  const issues: SchemaIssue[] = [];
  const live = new Set(stepIds);
  const used = new Set(stepIds);
  const known = (id: string | null) => id === null || live.has(id);
  ops.forEach((op, i) => {
    const at = `/ops/${i}`;
    switch (op.op) {
      case 'add':
        if (!known(op.afterStepId)) issues.push(issue(`${at}/afterStepId`, 'unknown step ID'));
        if (used.has(op.step.id)) issues.push(issue(`${at}/step/id`, 'step ID already used'));
        // Checked per add, like the API's applyPatch, so both refuse the same patches.
        if (live.size >= MAX_STEPS) issues.push(issue(at, `more than ${MAX_STEPS} steps`));
        live.add(op.step.id);
        used.add(op.step.id);
        break;
      case 'remove':
        if (!live.has(op.stepId)) issues.push(issue(`${at}/stepId`, 'unknown step ID'));
        else if (live.size === 1) issues.push(issue(at, 'the last step cannot be removed'));
        else live.delete(op.stepId);
        break;
      case 'move':
        if (!live.has(op.stepId)) issues.push(issue(`${at}/stepId`, 'unknown step ID'));
        if (!known(op.afterStepId) || op.afterStepId === op.stepId) {
          issues.push(issue(`${at}/afterStepId`, 'unknown step ID'));
        }
        break;
      case 'update':
        if (!live.has(op.stepId)) issues.push(issue(`${at}/stepId`, 'unknown step ID'));
        break;
    }
  });
  return issues;
}

/** The prompt's output schema with the closed vocabulary as the only concept IDs. */
function withVocabulary(
  schema: Record<string, unknown>,
  vocabulary: ConceptVocabulary,
): Record<string, unknown> {
  const out = structuredClone(schema) as { $defs: { conceptId: Record<string, unknown> } };
  out.$defs.conceptId['enum'] = vocabulary.concepts.map((c) => c.id);
  return out as unknown as Record<string, unknown>;
}

export function createRoutinePatcher(options: RoutinePatcherOptions): RoutinePatcher {
  const { vocabulary } = options;
  const source = options.prompt;
  const load =
    typeof source === 'function'
      ? source
      : source
        ? () => Promise.resolve(source)
        : () => loadPrompt('edit-patch');
  let loaded: Promise<LoadedPrompt> | undefined;
  const prompt = () => {
    loaded ??= load().catch((error: unknown) => {
      // Forget the failure, so the next call loads again instead of failing until restart.
      loaded = undefined;
      throw error;
    });
    return loaded;
  };
  let schemaValidator: ((data: unknown) => ValidationResult<{ ops: PlacedOp[] }>) | undefined;

  return {
    async propose(ctx, input) {
      // Read before the first await, so a purge at any later point drops this call's writes.
      const epoch = options.cache.epoch(ctx.userId);
      const instruction = input.instruction.normalize('NFC').trim();
      if (instruction === '') throw new LlmInputError('empty');
      if (instruction.length > MAX_INSTRUCTION_CHARS) throw new LlmInputError('too-long');
      const editPatch = await prompt();

      const schema = withVocabulary(editPatch.schema, vocabulary);
      schemaValidator ??= createSchemaValidator<{ ops: PlacedOp[] }>(schema);
      const validateSchema = schemaValidator;
      const stepIds = input.routine.steps.map((s) => s.id);
      const steps = input.routine.steps.map((s) => ({
        id: s.id,
        label: s.label,
        conceptId: s.conceptId,
        ...(s.time !== undefined && { time: s.time }),
      }));

      const { value, provenance } = await runStage(
        options,
        ctx,
        {
          prompt: editPatch,
          system: editPatch.render({
            concepts_localised: localisedConceptList(vocabulary, ctx.locale),
          }),
          user: JSON.stringify({
            locale: ctx.locale,
            routine: { title: input.routine.title, steps },
            instruction,
          }),
          schemaName: 'edit_patch',
          schema,
          validate: (data): ValidationResult<{ ops: PatchOp[] }> => {
            const checked = validateSchema(data);
            if (!checked.ok) return checked;
            // edit-patch@1.1.0 names places in the parent's words; 1.0.0 ops pass through.
            const placed = resolvePlacements(stepIds, checked.value.ops);
            if (!placed.ok) return placed;
            // A time changes only when the instruction says one (edit-guards.ts).
            const ops = dropUnaskedTimes(ctx.locale, instruction, placed.ops);
            if (ops.length === 0) {
              return {
                ok: false,
                issues: [
                  {
                    path: '/ops',
                    keyword: 'time',
                    // Only reached when the instruction names no time (dropUnaskedTimes keeps
                    // every op otherwise). The move hint is deliberate: with a neutral text the
                    // dev model repeated the time-only answer on 3 of 20 tuning move cases.
                    message:
                      'the instruction names no time, so change no time; to put a step somewhere, answer one move with a place',
                  },
                ],
              };
            }
            const issues = checkPatchTargets(stepIds, ops);
            return issues.length > 0 ? { ok: false, issues } : { ok: true, value: { ops } };
          },
          maxTokens: editPatch.maxTokens(0),
          contextDigest: vocabulary.digest,
        },
        epoch,
        input.signal,
      );

      const patch = validateRoutinePatch({
        schemaVersion: ROUTINE_PATCH_SCHEMA_VERSION,
        baseRoutineId: input.routine.id,
        ops: value.ops,
      });
      // The prompt schema mirrors the patch schema, so this holds unless the two drift apart.
      if (!patch.ok) throw new LlmOutputInvalidError(patch.issues, provenance.leftEu);
      return { patch: patch.value, provenance };
    },
  };
}
