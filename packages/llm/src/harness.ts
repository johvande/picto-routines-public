import {
  createSchemaValidator,
  type Layout,
  type PartOfDay,
  type SchemaIssue,
  type ValidationResult,
} from '@picto/schema';
import type { ParseCache } from './cache.js';
import { LlmInputError, withEarlierLeftEu } from './errors.js';
import { loadPrompt, type LoadedPrompt } from './prompts.js';
import type { LlmRouter, RouteContext, RouteTarget } from './router.js';
import { runStage as runCachedStage, type Stage, type StageProvenance } from './stage.js';
import type { ProviderId } from './types.js';
import {
  conceptTermIndex,
  localisedConceptList,
  normaliseTerm,
  termsFor,
  type ConceptVocabulary,
} from './vocabulary.js';

// Two-stage step parsing (LLM-06, llm-harness-spec sections 2, 5 and 6):
// stage 1 `parse-steps` turns the parent's text into canonical English intents with a
// concept hint from the closed vocabulary (LLM-09); stage 2 `localise-labels` writes one
// label per step in the locale. Each stage goes through the router (EU first, quota,
// temperature 0 and seed), is validated against its output schema with one retry
// (completeStructured, LLM-04) and is cached per account (LLM-07). The parent's text and
// the prompts are never logged and never put in an error.

/** Longest text the harness sends to a model. Claude's value (open question S12). */
export const MAX_INPUT_CHARS = 4000;

// The closed enums come from the routine schema types (DM-02), not a parallel list.
type Template = Layout['template'];

/** Stage 1 output, as in prompts/parse-steps/<version>/output.schema.json. */
interface Stage1Output {
  steps: {
    intent: string;
    conceptHint: string | null;
    /**
     * The parent's words for the step (1.1.0 and later; 1.0.0 has none). Used only for the
     * local term check below; never copied into a ParsedStep, a routine, a log or an error.
     */
    source?: string;
    time: string | null;
    /** Always null (schema `type: null`), so no model free text is cached (DM-04). */
    notes: null;
  }[];
  partOfDay: PartOfDay;
  layoutSuggestion: Template | null;
}

/** Stage 2 output, as in prompts/localise-labels/1.0.0/output.schema.json. */
interface Stage2Output {
  title: string;
  labels: string[];
}

export type { StageProvenance } from './stage.js';

export interface ParsedStep {
  intent: string;
  conceptHint: string | null;
  /**
   * `model`: the concept stage 1 chose. `locale-term`: the parent's words for the step are
   * exactly one concept's label or synonym in the request locale, so the harness took that
   * concept and its English label as intent (S12-1). `shift-guard`: the words matched another
   * concept, but taking it would leave a step of that concept without its own place in the
   * parent's text (a source shifted by a step, S12b-2), so the model's concept (or no
   * concept) stayed. Lets evals count overrides and guarded steps.
   */
  hintSource: 'model' | 'locale-term' | 'shift-guard';
  time: string | null;
  /** Stage 2 label, NFC-normalised and trimmed. */
  label: string;
}

export interface ParsedRoutine {
  locale: string;
  title: string;
  partOfDay: PartOfDay;
  layoutSuggestion: Template | null;
  steps: ParsedStep[];
  /** Fields for routine.provenance: stage 1 decides the steps, so its prompt and model. */
  provenance: { promptId: string; modelProvider: ProviderId; modelId: string; leftEu: boolean };
  stages: { parseSteps: StageProvenance; localiseLabels: StageProvenance };
}

export interface StepParser {
  /** `signal`: the caller's cancellation (S11-10); no provider call is made after it aborts. */
  parse(ctx: RouteContext, input: { text: string; signal?: AbortSignal }): Promise<ParsedRoutine>;
}

export interface StepParserOptions {
  router: LlmRouter;
  /** The router's configured targets for a locale, in order (`routeTargets(config, locale)`). */
  targets: (locale: string) => RouteTarget[];
  cache: ParseCache;
  /** The configured seed (`ProvidersConfig.seed`), part of the cache key (LLM-07). */
  seed: number;
  vocabulary: ConceptVocabulary;
  /**
   * The two prompts, or a loader for them. Defaults to loading the active versions from
   * packages/llm/prompts. A failed load is retried on the next parse.
   */
  prompts?: StagePrompts | (() => Promise<StagePrompts>);
}

export interface StagePrompts {
  parseSteps: LoadedPrompt;
  localiseLabels: LoadedPrompt;
}

const loadActivePrompts = async (): Promise<StagePrompts> => {
  const [parseSteps, localiseLabels] = await Promise.all([
    loadPrompt('parse-steps'),
    loadPrompt('localise-labels'),
  ]);
  return { parseSteps, localiseLabels };
};

const clone = <T>(value: T): T => structuredClone(value);

/** Stage 1 schema with the vocabulary filled in as the closed set for conceptHint. */
function withVocabulary(
  schema: Record<string, unknown>,
  vocabulary: ConceptVocabulary,
): Record<string, unknown> {
  const out = clone(schema) as {
    properties: { steps: { items: { properties: { conceptHint: Record<string, unknown> } } } };
  };
  out.properties.steps.items.properties.conceptHint['enum'] = [
    ...vocabulary.concepts.map((c) => c.id),
    null,
  ];
  return out as unknown as Record<string, unknown>;
}

/** Stage 2 schema with the label count fixed to the number of steps. */
function withLabelCount(schema: Record<string, unknown>, count: number): Record<string, unknown> {
  const out = clone(schema) as { properties: { labels: Record<string, unknown> } };
  out.properties.labels['minItems'] = count;
  out.properties.labels['maxItems'] = count;
  return out as unknown as Record<string, unknown>;
}

type CheckedStep = Omit<Stage1Output['steps'][number], 'source' | 'notes'> & {
  hintSource: ParsedStep['hintSource'];
};

const WORD_BEFORE = /[\p{L}\p{M}\p{N}]$/u;
const WORD_AFTER = /^[\p{L}\p{M}\p{N}]/u;

/** Start (inclusive) and end (exclusive) of a phrase in the normalised text. */
type Span = readonly [number, number];

/** Where `part` occurs in `whole` with no letter, mark or digit right next to it. */
function phraseSpans(whole: string, part: string): Span[] {
  const spans: Span[] = [];
  if (part === '') return spans;
  for (let at = whole.indexOf(part); at !== -1; at = whole.indexOf(part, at + 1)) {
    // Two code units on each side hold one whole code point, so a surrogate pair counts as one
    // letter (the `u` flag); a short slice keeps a 4000-character text linear per occurrence.
    const before = whole.slice(Math.max(0, at - 2), at);
    const after = whole.slice(at + part.length, at + part.length + 2);
    if (!WORD_BEFORE.test(before) && !WORD_AFTER.test(after)) spans.push([at, at + part.length]);
  }
  return spans;
}

/**
 * Places each step's source in the text, keeping the step order. A source counts as in order
 * when it can be placed both from the start (the first occurrence after the previous step)
 * and from the end (the last occurrence before the next step); sources the model swapped
 * fail one of the two. Steps whose source is not in the text are skipped. A source that is
 * out of order gets its first occurrence as span; that only decides which terms of the model's
 * concept lie inside it, and every other term vetoes for such a step anyway.
 */
function placeSources(occurrences: Span[][]): { span: Span | undefined; inOrder: boolean }[] {
  const forward: (Span | undefined)[] = [];
  let cursor = 0;
  for (const spans of occurrences) {
    const at = spans.find(([start]) => start >= cursor);
    forward.push(at);
    if (at) cursor = at[1];
  }
  const backward: (Span | undefined)[] = [];
  let limit = Number.POSITIVE_INFINITY;
  for (let i = occurrences.length - 1; i >= 0; i -= 1) {
    const at = occurrences[i]?.findLast(([, end]) => end <= limit);
    backward[i] = at;
    if (at) limit = at[0];
  }
  return occurrences.map((spans, i) => ({
    span: forward[i] ?? spans[0],
    inOrder: forward[i] !== undefined && backward[i] !== undefined,
  }));
}

/**
 * Deterministic check after a valid stage 1 answer (S12-1): a step whose `source` is in the
 * parent's text and is exactly the label or synonym of one live concept in the request locale
 * takes that concept, with its English label as intent. The model's choice stays for a term
 * shared by two concepts, a source that is not in the text, a source the model gave as a
 * longer phrase, a local term of the model's own concept that overlaps the source without
 * lying inside it (a shortened source, "drinken" out of "water drinken"), and such a term
 * elsewhere in the text when the source is out of the step order (swapped sources). A term
 * of the model's concept inside the source ("drinken" in "water drinken") never keeps it.
 * A shift guard then undoes overrides that would leave a step of their concept without its own
 * place in the text (sources shifted by a step, S12b-2), marked `shift-guard`.
 * The result is always an ID from the closed vocabulary. Exported for tests only.
 */
export function checkLocaleTerms(
  steps: Stage1Output['steps'],
  text: string,
  locale: string,
  vocabulary: ConceptVocabulary,
): CheckedStep[] {
  const index = conceptTermIndex(vocabulary, locale);
  const model = (s: Stage1Output['steps'][number]): CheckedStep => ({
    intent: s.intent,
    conceptHint: s.conceptHint,
    time: s.time,
    hintSource: 'model',
  });
  if (index.size === 0) return steps.map(model);
  const english = new Map(vocabulary.concepts.map((c) => [c.id, c.label]));
  const byId = new Map(vocabulary.concepts.map((c) => [c.id, c]));
  const haystack = normaliseTerm(text, locale);
  const words = steps.map((s) => (s.source === undefined ? '' : normaliseTerm(s.source, locale)));
  const placed = placeSources(words.map((w) => phraseSpans(haystack, w)));
  const termSpanCache = new Map<string, Span[]>();
  /** Where the parent's text holds a local label or synonym of this concept. */
  const termSpans = (id: string | null): Span[] => {
    if (id === null) return [];
    const known = termSpanCache.get(id);
    if (known) return known;
    const concept = byId.get(id);
    const local = concept && termsFor(concept, locale);
    const spans = local
      ? [local.label, ...local.synonyms].flatMap((t) =>
          phraseSpans(haystack, normaliseTerm(t, locale)),
        )
      : [];
    termSpanCache.set(id, spans);
    return spans;
  };
  const checked = steps.map((s, i): CheckedStep => {
    const { conceptHint, time } = s;
    const kept = model(s);
    const phrase = words[i] ?? '';
    const { span, inOrder } = placed[i] ?? { span: undefined, inOrder: false };
    if (phrase === '' || !span) return kept;
    const concept = index.get(phrase);
    const label = concept ? english.get(concept) : undefined;
    if (!concept || concept === conceptHint || !label) return kept;
    const [from, to] = span;
    const vetoed = termSpans(conceptHint).some(([start, end]) => {
      if (start >= from && end <= to) return false;
      const overlaps = start < to && end > from;
      return overlaps || !inOrder;
    });
    if (vetoed) return kept;
    return {
      intent: label.toLocaleLowerCase('en'),
      conceptHint: concept,
      time,
      hintSource: 'locale-term',
    };
  });

  // Shift guard (S12b-2): every step that holds an override's target must stand on its own
  // place in the text with a term of that concept, in step order. Sources shifted by a step
  // leave a step without one: two steps on one place, or a step whose words are another
  // concept's while the only free place of its concept lies outside its neighbours. Undoing
  // those overrides brings back the next concept of the chain, so the loop undoes the whole
  // chain. Swapped or shifted concepts with right sources stand on their own places and stay
  // fixed. A step the model gave no concept has nothing to protect and keeps its override,
  // unless the chain runs through it (see `shiftRun`).
  // Words a step the model gave a concept stands on. A null step's words are left out: in a
  // shift they sit on the words the shift skipped, and there is no model answer behind them.
  const modelSpans = placed.flatMap((p, i) =>
    p.span && steps[i]?.conceptHint != null ? [p.span] : [],
  );
  const covered = ([from, to]: Span) => modelSpans.some(([start, end]) => start < to && end > from);
  const placeCache = new Map<string, Span[]>();
  /** Places in the text with a term of the concept; overlapping terms are one place. */
  const places = (id: string): Span[] => {
    const known = placeCache.get(id);
    if (known) return known;
    const merged: [number, number][] = [];
    for (const [from, to] of [...termSpans(id)].sort((a, b) => a[0] - b[0])) {
      const last = merged.at(-1);
      if (last && from < last[1]) last[1] = Math.max(last[1], to);
      else merged.push([from, to]);
    }
    placeCache.set(id, merged);
    return merged;
  };
  const spanOf = (i: number) => placed[i]?.span;
  const nearestSpan = (i: number, by: -1 | 1): Span | undefined => {
    for (let j = i + by; j >= 0 && j < steps.length; j += by) {
      const span = spanOf(j);
      if (span) return span;
    }
    return undefined;
  };
  /**
   * Whether more steps hold the concept than it has places for. Steps take places in step
   * order: a step whose words lie on a place of the concept takes that one, any other step the
   * first free place between its neighbours' words.
   */
  const isOver = (id: string): boolean => {
    const used = new Set<number>();
    const own = places(id);
    for (const [i, s] of checked.entries()) {
      if (s.conceptHint !== id) continue;
      const span = spanOf(i);
      const at = span ? own.findIndex(([from, to]) => from < span[1] && to > span[0]) : -1;
      const low = nearestSpan(i, -1)?.[1] ?? 0;
      const high = nearestSpan(i, 1)?.[0] ?? Number.POSITIVE_INFINITY;
      const pick =
        at !== -1
          ? used.has(at)
            ? -1
            : at
          : own.findIndex(([from, to], k) => !used.has(k) && from >= low && to <= high);
      if (pick === -1) return true;
      used.add(pick);
    }
    return false;
  };
  const overridden = (i: number) => checked[i]?.hintSource === 'locale-term';
  const guarded = (i: number) => overridden(i) && steps[i]?.conceptHint != null;
  /**
   * Overrides right before (`by` -1) or after (+1) step `at`, across null steps, whose far end
   * replaced a model concept and shows a shift: that concept has a place in the text beyond
   * its words that no model step's words cover (the words the shift skipped). The run holds
   * those overrides and the null steps' fills between them. Empty without such evidence.
   */
  const shiftRun = (at: number, by: -1 | 1): number[] => {
    const run: number[] = [];
    let head: number | undefined;
    for (let j = at + by; j >= 0 && j < steps.length; j += by) {
      if (guarded(j)) head = j;
      else if (steps[j]?.conceptHint != null) break;
      if (overridden(j)) run.push(j);
    }
    // Fills past the far end are not part of the chain.
    if (head !== undefined) run.splice(run.indexOf(head) + 1);
    const span = head === undefined ? undefined : spanOf(head);
    const id = head === undefined ? null : (steps[head]?.conceptHint ?? null);
    if (!span || id === null) return [];
    const skipped = places(id).some(
      (place) => !covered(place) && (by < 0 ? place[1] <= span[0] : place[0] >= span[1]),
    );
    return skipped ? run : [];
  };
  const undo = (list: number[]) => {
    for (const i of list) {
      const original = steps[i];
      if (original) checked[i] = { ...model(original), hintSource: 'shift-guard' };
    }
  };
  for (;;) {
    let changed = false;
    const targets = [...new Set(checked.flatMap((s, i) => (overridden(i) ? [s.conceptHint] : [])))];
    for (const id of targets) {
      if (id === null || !isOver(id)) continue;
      const to = checked.flatMap((s, i) => (overridden(i) && s.conceptHint === id ? [i] : []));
      const fills = to.filter((i) => !guarded(i));
      const replaced = to.filter((i) => guarded(i));
      if (fills.length === 0) {
        undo(replaced);
      } else {
        // A null step on the duplicate: a shift that runs through it shows at the far end of
        // the overrides next to it; without that evidence the null step's override yields to
        // a replaced concept, and with no replaced concept there is nothing to protect.
        const runs = fills.flatMap((i) => [...shiftRun(i, -1), ...shiftRun(i, 1)]);
        undo(runs);
        if (runs.length > 0 ? isOver(id) : replaced.length > 0) undo(fills);
        else if (runs.length === 0) continue;
      }
      changed = true;
    }
    // Each change undoes at least one override and none comes back, so the loop ends.
    if (!changed) return checked;
  }
}

export function createStepParser(options: StepParserOptions): StepParser {
  const { router, targets, cache, seed, vocabulary } = options;
  const source = options.prompts;
  const load =
    typeof source === 'function'
      ? source
      : source
        ? () => Promise.resolve(source)
        : loadActivePrompts;
  let loaded: Promise<StagePrompts> | undefined;
  const prompts = () => {
    loaded ??= load().catch((error: unknown) => {
      // Forget the failure, so the next parse loads again instead of failing until restart.
      loaded = undefined;
      throw error;
    });
    return loaded;
  };

  const conceptList = vocabulary.concepts.map((c) => `${c.id} = ${c.label}`).join('\n');
  // Compiled once per parser: the vocabulary does not change during its life.
  let stage1Validator: ((data: unknown) => ValidationResult<Stage1Output>) | undefined;
  let stage2Validator: ((data: unknown) => ValidationResult<Stage2Output>) | undefined;

  /** One cached, validated stage (stage.ts); `epoch` is read when parse() was called. */
  const runStage = <T>(
    ctx: RouteContext,
    stage: Stage<T>,
    epoch: number,
    signal: AbortSignal | undefined,
  ) => runCachedStage({ router, targets, cache, seed }, ctx, stage, epoch, signal);

  return {
    async parse(ctx, input) {
      // Read before the first await, so a purge at any later point drops this call's writes.
      const epoch = cache.epoch(ctx.userId);
      const text = input.text.normalize('NFC').trim();
      if (text === '') throw new LlmInputError('empty');
      if (text.length > MAX_INPUT_CHARS) throw new LlmInputError('too-long');
      const { parseSteps, localiseLabels } = await prompts();

      const stage1Schema = withVocabulary(parseSteps.schema, vocabulary);
      stage1Validator ??= createSchemaValidator<Stage1Output>(stage1Schema);
      const s1 = await runStage(
        ctx,
        {
          prompt: parseSteps,
          // 1.0.0 uses `{{CONCEPTS}}` (English only), 1.1.0 `{{CONCEPTS_LOCALISED}}`; each
          // version fills only its own placeholder, so 1.0.0 renders as it always did.
          system: parseSteps.render({
            concepts: conceptList,
            concepts_localised: localisedConceptList(vocabulary, ctx.locale),
          }),
          user: JSON.stringify({ locale: ctx.locale, text }),
          schemaName: 'parse_steps',
          schema: stage1Schema,
          validate: stage1Validator,
          maxTokens: parseSteps.maxTokens(0),
          contextDigest: vocabulary.digest,
        },
        epoch,
        input.signal,
      );
      // After the cache too, so a cached answer gets the same check as a fresh one.
      const steps = checkLocaleTerms(s1.value.steps, text, ctx.locale, vocabulary);

      stage2Validator ??= createSchemaValidator<Stage2Output>(localiseLabels.schema);
      const validate2 = stage2Validator;
      const countIssue: SchemaIssue = {
        path: '/labels',
        keyword: 'count',
        message: `must have exactly ${steps.length} items, one per step`,
      };
      let s2: { value: Stage2Output; provenance: StageProvenance };
      try {
        s2 = await runStage(
          ctx,
          {
            prompt: localiseLabels,
            system: localiseLabels.render({}),
            user: JSON.stringify({
              locale: ctx.locale,
              text,
              steps: steps.map((s) => ({ intent: s.intent })),
            }),
            schemaName: 'localise_labels',
            schema: withLabelCount(localiseLabels.schema, steps.length),
            validate: (data) => {
              const checked = validate2(data);
              if (checked.ok && checked.value.labels.length !== steps.length) {
                return { ok: false, issues: [countIssue] };
              }
              return checked;
            },
            // One label per step plus the title.
            maxTokens: localiseLabels.maxTokens(steps.length + 1),
            contextDigest: '',
          },
          epoch,
          input.signal,
        );
      } catch (error) {
        throw withEarlierLeftEu(error, s1.provenance.leftEu);
      }

      const leftEu = s1.provenance.leftEu || s2.provenance.leftEu;
      return {
        locale: ctx.locale,
        title: s2.value.title.normalize('NFC').trim(),
        partOfDay: s1.value.partOfDay,
        layoutSuggestion: s1.value.layoutSuggestion,
        steps: steps.map((s, i) => ({
          intent: s.intent,
          conceptHint: s.conceptHint,
          hintSource: s.hintSource,
          time: s.time,
          label: (s2.value.labels[i] ?? '').normalize('NFC').trim(),
        })),
        provenance: {
          promptId: s1.provenance.promptId,
          modelProvider: s1.provenance.modelProvider,
          modelId: s1.provenance.modelId,
          leftEu,
        },
        stages: { parseSteps: s1.provenance, localiseLabels: s2.provenance },
      };
    },
  };
}
