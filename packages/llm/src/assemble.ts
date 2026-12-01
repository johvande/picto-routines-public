import {
  ROUTINE_SCHEMA_VERSION,
  validateRoutine,
  type Match,
  type Paper,
  type Routine,
  type SchemaIssue,
  type Step,
  type SymbolRef,
} from '@picto/schema';
import type { ParsedRoutine } from './harness.js';
import { checkLabels, type LabelFlag } from './label-check.js';

// Routine assembly (llm-harness-spec section 2): parsed steps plus retrieval give one
// routine document (routine.schema.json), validated before it is returned. Symbols and match
// data come from retrieval only, never from model output (LLM-01, ADR-0011). Model `notes`
// are never copied: notes are the parent's own field (DM-04).

/**
 * Retrieval port, the shape of `Retriever.match` in packages/retrieval (S-09, S-10), kept by
 * shape because packages/llm does not depend on retrieval.
 */
export interface StepMatcher {
  match(
    step: { label: string; locale: string; conceptHint?: string },
    ctx: { childId: string; accountId: string; setId: string },
  ): Promise<{ conceptId: string; symbol: SymbolRef; match: Match }>;
}

export interface AssembleOptions {
  matcher: StepMatcher;
  childId: string;
  accountId: string;
  setId: string;
  inputMode: 'text' | 'voice';
  paper: Paper;
  newId?: () => string;
  now?: () => Date;
}

/** The assembled document failed routine.schema.json. Issues carry paths, never values. */
export class RoutineAssemblyError extends Error {
  readonly issues: SchemaIssue[];

  constructor(issues: SchemaIssue[]) {
    super('Assembled routine failed schema validation');
    this.name = 'RoutineAssemblyError';
    this.issues = issues;
  }
}

export async function assembleRoutine(
  parsed: ParsedRoutine,
  options: AssembleOptions,
): Promise<{ routine: Routine; labelFlags: LabelFlag[] }> {
  const ctx = { childId: options.childId, accountId: options.accountId, setId: options.setId };
  const steps: Step[] = [];
  for (const [i, step] of parsed.steps.entries()) {
    const found = await options.matcher.match(
      {
        label: step.label,
        locale: parsed.locale,
        ...(step.conceptHint !== null && { conceptHint: step.conceptHint }),
      },
      ctx,
    );
    // Resolved: the concept that goes with the symbol. Unresolved: the model's concept when
    // it gave one, else the best candidate's (S09-8).
    const conceptId =
      found.symbol.kind === 'unresolved' && step.conceptHint !== null
        ? step.conceptHint
        : found.conceptId;
    steps.push({
      id: `s${i + 1}`,
      conceptId,
      // Child memory is read under the hint only (match()), so only such a step may remember
      // a picture of another concept (S23b-0 option (c), ADR-0084). Left off otherwise.
      ...(conceptId === step.conceptHint && { conceptFromHint: true }),
      label: step.label,
      symbol: found.symbol,
      match: found.match,
      ...(step.time !== null && { time: step.time }),
    });
  }

  const now = (options.now ?? (() => new Date()))().toISOString();
  const candidate = {
    schemaVersion: ROUTINE_SCHEMA_VERSION,
    id: (options.newId ?? (() => crypto.randomUUID()))(),
    childId: options.childId,
    title: parsed.title,
    locale: parsed.locale,
    partOfDay: parsed.partOfDay,
    steps,
    layout: { template: parsed.layoutSuggestion ?? 'vertical-strip', paper: options.paper },
    provenance: {
      inputMode: options.inputMode,
      promptId: parsed.provenance.promptId,
      modelProvider: parsed.provenance.modelProvider,
      modelId: parsed.provenance.modelId,
      leftEu: parsed.provenance.leftEu,
    },
    createdAt: now,
    updatedAt: now,
  };
  const checked = validateRoutine(candidate);
  if (!checked.ok) throw new RoutineAssemblyError(checked.issues);

  const labelFlags = checkLabels({
    locale: parsed.locale,
    title: checked.value.title,
    steps: checked.value.steps.map((s) => ({ id: s.id, label: s.label })),
  });
  return { routine: checked.value, labelFlags };
}
