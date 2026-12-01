// Generated from packages/schema/routine-patch.schema.json by src/codegen.ts. Do not edit by hand.
// Regenerate with: pnpm --filter @picto/schema generate

/**
 * A step ID of the routine (routine.schema.json steps[].id).
 */
export type StepId = string;

/**
 * Edit-by-instruction output (LLM-08, ADR-0018): a list of operations on an existing routine, applied in order, so untouched steps cannot change. Steps are addressed by step ID. The model never outputs a symbol (LLM-01): an added step carries concept, label and time only, and retrieval fills its picture when the patch is applied. Version 1.0.0 since S-30.
 */
export interface RoutineEditPatch {
  schemaVersion: '1.0.0';
  baseRoutineId: string;
  /**
   * @minItems 1
   * @maxItems 20
   */
  ops: [
    (
      | {
          op: 'add';
          /**
           * The step the new step goes after; null puts it first.
           */
          afterStepId: StepId | null;
          step: NewStep;
        }
      | {
          op: 'remove';
          stepId: StepId;
        }
      | {
          op: 'move';
          stepId: StepId;
          /**
           * The step it goes after; null moves it first.
           */
          afterStepId: StepId | null;
        }
      | {
          op: 'update';
          stepId: StepId;
          /**
           * A new conceptId gives the step a new picture from retrieval when the patch is applied; null clears a time or duration.
           */
          fields: {
            /**
             * Free Unicode text, NFC normalised by the API before storage (I18N-06). Script-agnostic: Latin, Greek and Cyrillic must all pass (I18N-03).
             */
            label?: string;
            /**
             * Stable, language-neutral concept key from the concept layer (PIC-03), for example hygiene.brush-teeth. Concept IDs never change when a symbol set is swapped or a language is added.
             */
            conceptId?: string;
            time?: string | null;
            durationMinutes?: number | null;
          };
        }
    ),
    ...(
      | {
          op: 'add';
          /**
           * The step the new step goes after; null puts it first.
           */
          afterStepId: StepId | null;
          step: NewStep;
        }
      | {
          op: 'remove';
          stepId: StepId;
        }
      | {
          op: 'move';
          stepId: StepId;
          /**
           * The step it goes after; null moves it first.
           */
          afterStepId: StepId | null;
        }
      | {
          op: 'update';
          stepId: StepId;
          /**
           * A new conceptId gives the step a new picture from retrieval when the patch is applied; null clears a time or duration.
           */
          fields: {
            /**
             * Free Unicode text, NFC normalised by the API before storage (I18N-06). Script-agnostic: Latin, Greek and Cyrillic must all pass (I18N-03).
             */
            label?: string;
            /**
             * Stable, language-neutral concept key from the concept layer (PIC-03), for example hygiene.brush-teeth. Concept IDs never change when a symbol set is swapped or a language is added.
             */
            conceptId?: string;
            time?: string | null;
            durationMinutes?: number | null;
          };
        }
    )[],
  ];
}
/**
 * A step the patch adds. No symbol and no match: retrieval picks the picture (LLM-01, PIC-04). The ID must not be in use in the routine.
 */
export interface NewStep {
  id: StepId;
  /**
   * Stable, language-neutral concept key from the concept layer (PIC-03), for example hygiene.brush-teeth. Concept IDs never change when a symbol set is swapped or a language is added.
   */
  conceptId: string;
  /**
   * Free Unicode text, NFC normalised by the API before storage (I18N-06). Script-agnostic: Latin, Greek and Cyrillic must all pass (I18N-03).
   */
  label: string;
  /**
   * Local wall-clock time, 24h, HH:MM. Display format follows the locale.
   */
  time?: string;
  durationMinutes?: number;
}
