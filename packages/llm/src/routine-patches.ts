import type { Match, RoutineEditPatch, SymbolRef } from '@picto/schema';
import type { StepMatcher } from './assemble.js';
import type { PatchBaseRoutine, RoutinePatcher } from './edit-patch.js';
import { checkLabels, type LabelFlag } from './label-check.js';
import type { StageProvenance } from './stage.js';

// S-30: edit by instruction for the API routines module (LLM-08). propose() asks the model
// for a patch and checks the labels it writes (LLM-09); resolve() asks retrieval for the
// picture of an added step or of a step whose concept the patch changed (PIC-04), never the
// model (LLM-01). Neither writes child memory: a patch is not a parent's pick (ADR-0084). The
// account is always the session user: the API passes `userId` from the session only.

export interface RoutinePatchInput {
  /** The logged-in parent. */
  userId: string;
  childId: string;
  /** The account locale, canonical BCP 47 case (S11-11). */
  locale: string;
  routine: PatchBaseRoutine;
  instruction: string;
  signal?: AbortSignal;
}

export interface ResolvedStep {
  id: string;
  conceptId: string;
  /** The concept is the patch's concept, the key child memory is read under (S23b-0). */
  conceptFromHint: boolean;
  symbol: SymbolRef;
  match: Match;
}

export interface RoutinePatches {
  propose(input: RoutinePatchInput): Promise<{
    patch: RoutineEditPatch;
    labelFlags: LabelFlag[];
    provenance: StageProvenance;
  }>;
  resolve(input: {
    userId: string;
    childId: string;
    locale: string;
    steps: readonly { id: string; conceptId: string; label: string }[];
  }): Promise<ResolvedStep[]>;
}

/** The labels the patch writes, by step ID, in op order. */
function patchLabels(patch: RoutineEditPatch): { id: string; label: string }[] {
  return patch.ops.flatMap((op) => {
    if (op.op === 'add') return [{ id: op.step.id, label: op.step.label }];
    if (op.op === 'update' && op.fields.label !== undefined) {
      return [{ id: op.stepId, label: op.fields.label }];
    }
    return [];
  });
}

export function createRoutinePatches(options: {
  patcher: RoutinePatcher;
  matcher: StepMatcher;
  /** The active symbol set. */
  setId: string;
}): RoutinePatches {
  return {
    async propose(input) {
      const { patch, provenance } = await options.patcher.propose(
        { userId: input.userId, locale: input.locale },
        {
          routine: input.routine,
          instruction: input.instruction,
          ...(input.signal && { signal: input.signal }),
        },
      );
      // The title does not change, so only the patch's own labels are checked.
      const labelFlags = checkLabels({
        locale: input.locale,
        title: '',
        steps: patchLabels(patch),
      }).filter((flag) => flag.target === 'step');
      return { patch, labelFlags, provenance };
    },

    async resolve(input) {
      const ctx = { childId: input.childId, accountId: input.userId, setId: options.setId };
      const out: ResolvedStep[] = [];
      for (const step of input.steps) {
        const found = await options.matcher.match(
          { label: step.label, locale: input.locale, conceptHint: step.conceptId },
          ctx,
        );
        // Same rule as assembleRoutine: resolved takes the symbol's concept, unresolved the
        // hint. Child memory is read under the hint only (match()), hence conceptFromHint.
        const conceptId = found.symbol.kind === 'unresolved' ? step.conceptId : found.conceptId;
        out.push({
          id: step.id,
          conceptId,
          conceptFromHint: conceptId === step.conceptId,
          symbol: found.symbol,
          match: found.match,
        });
      }
      return out;
    },
  };
}
