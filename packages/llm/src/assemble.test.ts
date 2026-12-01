import { validateRoutine } from '@picto/schema';
import { describe, expect, it } from 'vitest';
import { assembleRoutine, RoutineAssemblyError, type AssembleOptions } from './assemble.js';
import type { ParsedRoutine } from './harness.js';
import { createFakeStepMatcher } from './testing/fake-step-matcher.js';

// S-12: the API assembles the routine document from parsed steps and retrieval (harness
// spec section 2); provenance on every generated routine (LLM-06, PRV-04); symbols come
// from retrieval only, never from model output (LLM-01, ADR-0011).

const CHILD = '0b5c8d1e-6f7a-4b8c-9d0e-1f2a3b4c5d6e';
const ACCOUNT = '1c6d9e2f-7a8b-4c9d-8e1f-2a3b4c5d6e7f';
const ROUTINE = '2d7e0f3a-8b9c-4dae-9f2a-3b4c5d6e7f80';

const parsed = (overrides: Partial<ParsedRoutine> = {}): ParsedRoutine => {
  const stage = {
    promptId: 'parse-steps@1.0.0',
    modelProvider: 'self-hosted' as const,
    modelId: 'dev-model:7b',
    leftEu: false,
    attempts: 1 as const,
  };
  return {
    locale: 'nl-BE',
    title: 'Ochtend',
    partOfDay: 'morning',
    layoutSuggestion: null,
    steps: [
      {
        intent: 'get up',
        conceptHint: 'daily.get-up',
        hintSource: 'model',
        time: '07:00',
        label: 'Opstaan',
      },
      {
        intent: 'practise piano',
        conceptHint: null,
        hintSource: 'model',
        time: null,
        label: 'Piano oefenen',
      },
    ],
    provenance: {
      promptId: 'parse-steps@1.0.0',
      modelProvider: 'self-hosted',
      modelId: 'dev-model:7b',
      leftEu: false,
    },
    stages: {
      parseSteps: stage,
      localiseLabels: { ...stage, promptId: 'localise-labels@1.0.0' },
    },
    ...overrides,
  };
};

const options = (overrides: Partial<AssembleOptions> = {}): AssembleOptions => ({
  matcher: createFakeStepMatcher(),
  childId: CHILD,
  accountId: ACCOUNT,
  setId: 'test-set',
  inputMode: 'text',
  paper: { size: 'A4', orientation: 'portrait' },
  newId: () => ROUTINE,
  now: () => new Date('2026-10-31T07:00:00.000Z'),
  ...overrides,
});

describe('assembleRoutine', () => {
  it('builds a routine that validates against routine.schema.json', async () => {
    const { routine } = await assembleRoutine(parsed(), options());
    expect(validateRoutine(routine)).toMatchObject({ ok: true });
    expect(routine).toMatchObject({
      schemaVersion: '1.1.0',
      id: ROUTINE,
      childId: CHILD,
      title: 'Ochtend',
      locale: 'nl-BE',
      partOfDay: 'morning',
      layout: { template: 'vertical-strip', paper: { size: 'A4', orientation: 'portrait' } },
      createdAt: '2026-10-31T07:00:00.000Z',
      updatedAt: '2026-10-31T07:00:00.000Z',
    });
    expect(routine.steps.map((s) => [s.id, s.label, s.time])).toEqual([
      ['s1', 'Opstaan', '07:00'],
      ['s2', 'Piano oefenen', undefined],
    ]);
  });

  it('stores promptId, modelProvider, modelId and leftEu in provenance', async () => {
    const { routine } = await assembleRoutine(parsed(), options({ inputMode: 'voice' }));
    expect(routine.provenance).toEqual({
      inputMode: 'voice',
      promptId: 'parse-steps@1.0.0',
      modelProvider: 'self-hosted',
      modelId: 'dev-model:7b',
      leftEu: false,
    });
  });

  it('copies leftEu true from the parse', async () => {
    const p = parsed();
    const { routine } = await assembleRoutine(
      { ...p, provenance: { ...p.provenance, modelProvider: 'mistral', leftEu: true } },
      options(),
    );
    expect(routine.provenance).toMatchObject({ modelProvider: 'mistral', leftEu: true });
  });

  it('asks retrieval with the localised label, the locale and the concept hint', async () => {
    const matcher = createFakeStepMatcher();
    await assembleRoutine(parsed(), options({ matcher }));
    expect(matcher.calls).toEqual([
      [
        { label: 'Opstaan', locale: 'nl-BE', conceptHint: 'daily.get-up' },
        { childId: CHILD, accountId: ACCOUNT, setId: 'test-set' },
      ],
      [
        { label: 'Piano oefenen', locale: 'nl-BE' },
        { childId: CHILD, accountId: ACCOUNT, setId: 'test-set' },
      ],
    ]);
  });

  it('takes symbol and match from retrieval, and keeps unresolved steps with 3 candidates', async () => {
    const { routine } = await assembleRoutine(parsed(), options());
    expect(routine.steps[0]).toMatchObject({
      conceptId: 'daily.get-up',
      symbol: { kind: 'set', setId: 'test-set', symbolId: 'fx-daily.get-up' },
      match: { method: 'hybrid-retrieval', confidence: 0.9 },
    });
    expect(routine.steps[1]?.symbol).toEqual({ kind: 'unresolved' });
    expect(routine.steps[1]?.match?.candidates).toHaveLength(3);
  });

  it('prefers the model concept for an unresolved step when it has one (S09-8)', async () => {
    const matcher = createFakeStepMatcher();
    const unresolving = {
      ...matcher,
      match: async (
        step: Parameters<typeof matcher.match>[0],
        c: Parameters<typeof matcher.match>[1],
      ) => {
        const result = await matcher.match({ label: step.label, locale: step.locale }, c);
        return result;
      },
    };
    const { routine } = await assembleRoutine(parsed(), options({ matcher: unresolving }));
    expect(routine.steps[0]?.symbol).toEqual({ kind: 'unresolved' });
    expect(routine.steps[0]?.conceptId).toBe('daily.get-up');
    expect(routine.steps[1]?.conceptId).toBe('daily.wait');
  });

  // S23b-0 option (c): match() reads child memory under the hint, so a cross-concept swap may
  // be remembered only for a step whose concept is the hint.
  describe('conceptFromHint', () => {
    /** Retrieval for the hinted step: resolved to `conceptId`, or unresolved. */
    const answering = (conceptId: string, resolved: boolean) => {
      const matcher = createFakeStepMatcher();
      return {
        ...matcher,
        match: async (
          step: Parameters<typeof matcher.match>[0],
          c: Parameters<typeof matcher.match>[1],
        ) => {
          const found = await matcher.match(step, c);
          if (!step.conceptHint) return found;
          return resolved
            ? { ...found, conceptId, symbol: { ...found.symbol, symbolId: `fx-${conceptId}` } }
            : await matcher.match({ label: step.label, locale: step.locale }, c);
        },
      };
    };

    it('marks a resolved step whose concept is the hint', async () => {
      const { routine } = await assembleRoutine(parsed(), options());
      expect(routine.steps[0]).toMatchObject({ conceptId: 'daily.get-up', conceptFromHint: true });
    });

    it('leaves the mark off when retrieval resolved another concept than the hint', async () => {
      const matcher = answering('daily.wake-up', true);
      const { routine } = await assembleRoutine(parsed(), options({ matcher }));
      expect(routine.steps[0]?.conceptId).toBe('daily.wake-up');
      expect(routine.steps[0]).not.toHaveProperty('conceptFromHint');
    });

    it('leaves the mark off for a step without a hint', async () => {
      const { routine } = await assembleRoutine(parsed(), options());
      expect(routine.steps[1]?.conceptId).toBe('daily.wait');
      expect(routine.steps[1]).not.toHaveProperty('conceptFromHint');
    });

    it('marks an unresolved step that takes the hint as its concept (S09-8)', async () => {
      const matcher = answering('daily.get-up', false);
      const { routine } = await assembleRoutine(parsed(), options({ matcher }));
      expect(routine.steps[0]).toMatchObject({
        conceptId: 'daily.get-up',
        symbol: { kind: 'unresolved' },
        conceptFromHint: true,
      });
    });
  });

  it('never copies model output into a symbol or notes (LLM-01, DM-04)', async () => {
    const p = parsed();
    const sneaky: ParsedRoutine = {
      ...p,
      steps: [
        {
          intent: 'fx-SENTINEL-SYMBOL',
          conceptHint: null,
          hintSource: 'model',
          time: null,
          label: 'Wachten',
        },
      ],
    };
    const { routine } = await assembleRoutine(sneaky, options());
    const text = JSON.stringify(routine);
    expect(text).not.toContain('SENTINEL');
    expect(routine.steps[0]).not.toHaveProperty('notes');
  });

  it('uses the layout the model suggested from the closed enum', async () => {
    const { routine } = await assembleRoutine(parsed({ layoutSuggestion: 'now-next' }), options());
    expect(routine.layout.template).toBe('now-next');
  });

  it('returns label flags with codes and step IDs only (LLM-09)', async () => {
    const p = parsed();
    const { labelFlags } = await assembleRoutine(
      { ...p, steps: [{ ...p.steps[0]!, label: 'Zie www.example.be' }] },
      options(),
    );
    expect(labelFlags).toEqual([{ target: 'step', stepId: 's1', code: 'link-or-email' }]);
  });

  it('refuses a document the schema rejects with a typed error carrying no content', async () => {
    const error = await assembleRoutine(
      parsed({ provenance: { ...parsed().provenance, modelId: 'm'.repeat(121) } }),
      options(),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RoutineAssemblyError);
    expect((error as RoutineAssemblyError).issues[0]?.path).toBe('/provenance/modelId');
    expect(JSON.stringify(error)).not.toContain('mmmm');
  });
});
