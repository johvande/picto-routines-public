import { createSchemaValidator, validateRoutinePatch } from '@picto/schema';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  MAX_INSTRUCTION_CHARS,
  checkPatchTargets,
  type PatchBaseRoutine,
  type RoutinePatcher,
} from './edit-patch.js';
import { resolvePlacements, type PlacedOp } from './edit-placement.js';
import { LlmInputError, LlmOutputInvalidError } from './errors.js';
import { ACTIVE_PROMPTS, loadPrompt } from './prompts.js';
import { testPatcher } from './testing/edit-patch-harness.js';
import { createFakeProvider, type FakeLlmProvider } from './testing/fake-provider.js';
import { loadMvpVocabulary } from './testing/vocabulary.js';
import type { ConceptVocabulary } from './vocabulary.js';

// S-30: prompt edit-patch through the real router with a fake provider (no model, no
// network). The answers are SYNTHETIC. The parent's instruction never shows in an error.

const ROUTINE: PatchBaseRoutine = {
  id: '0b6f2a7e-3c1d-4f8a-9b2e-5d4c3a2b1f01',
  title: 'Na school',
  steps: [
    { id: 's1', label: 'Naar huis', conceptId: 'travel.go-home' },
    { id: 's2', label: 'Vieruurtje', conceptId: 'meal.snack', time: '16:00' },
    { id: 's3', label: 'Huiswerk', conceptId: 'school.homework' },
  ],
};
const INSTRUCTION = 'SENTINEL-INSTRUCTION zwemles na het vieruurtje';
const ctx = { userId: 'acct-1', locale: 'nl-BE' };

const answer = (ops: unknown[]) => ({ content: JSON.stringify({ ops }) });
const addSwim = {
  op: 'add',
  afterStepId: 's2',
  step: { id: 's4', conceptId: 'sport.swimming-lesson', label: 'Zwemles' },
};

let vocabulary: ConceptVocabulary;
beforeAll(async () => {
  vocabulary = await loadMvpVocabulary();
});

async function setUp(
  version = '1.0.0',
): Promise<{ provider: FakeLlmProvider; patcher: RoutinePatcher }> {
  const provider = createFakeProvider({ id: 'self-hosted', region: 'eu' });
  const patcher = await testPatcher(
    provider,
    { baseUrl: 'http://127.0.0.1:51434/v1', model: 'dev-llm-placeholder', timeoutMs: 1000 },
    undefined,
    await loadPrompt('edit-patch', version),
  );
  return { provider, patcher };
}

describe('createRoutinePatcher (edit-patch@1.0.0)', () => {
  it('returns a patch valid against routine-patch.schema.json', async () => {
    const { provider, patcher } = await setUp();
    provider.script(answer([addSwim]));
    const { patch, provenance } = await patcher.propose(ctx, {
      routine: ROUTINE,
      instruction: INSTRUCTION,
    });
    expect(validateRoutinePatch(patch).ok).toBe(true);
    expect(patch).toEqual({ schemaVersion: '1.0.0', baseRoutineId: ROUTINE.id, ops: [addSwim] });
    expect(provenance).toMatchObject({
      promptId: 'edit-patch@1.0.0',
      modelProvider: 'self-hosted',
      leftEu: false,
      attempts: 1,
    });
  });

  it('sends the routine steps and the instruction as data, with the concept list', async () => {
    const { provider, patcher } = await setUp();
    provider.script(answer([addSwim]));
    await patcher.propose(ctx, { routine: ROUTINE, instruction: INSTRUCTION });
    const messages = provider.calls[0]?.messages ?? [];
    expect(messages[0]?.content).toContain('sport.swimming-lesson = ');
    const user = JSON.parse(messages.at(-1)?.content ?? '{}') as Record<string, unknown>;
    expect(user).toEqual({
      locale: 'nl-BE',
      routine: { title: 'Na school', steps: ROUTINE.steps },
      instruction: INSTRUCTION,
    });
  });

  it('retries once when the patch names a step that is not in the routine', async () => {
    const { provider, patcher } = await setUp();
    provider.script(answer([{ op: 'remove', stepId: 's9' }]), answer([addSwim]));
    const { patch, provenance } = await patcher.propose(ctx, {
      routine: ROUTINE,
      instruction: INSTRUCTION,
    });
    expect(patch.ops).toEqual([addSwim]);
    expect(provenance.attempts).toBe(2);
    expect(provider.calls[1]?.messages.at(-1)?.content).toContain('/ops/0/stepId');
  });

  it('refuses a concept outside the closed vocabulary', async () => {
    const { provider, patcher } = await setUp();
    const invented = { ...addSwim, step: { ...addSwim.step, conceptId: 'sport.underwater-rugby' } };
    provider.script(answer([invented]), answer([invented]));
    await expect(
      patcher.propose(ctx, { routine: ROUTINE, instruction: INSTRUCTION }),
    ).rejects.toBeInstanceOf(LlmOutputInvalidError);
  });

  it('refuses a duration change, which the editor cannot show in the diff', async () => {
    const { provider, patcher } = await setUp();
    const duration = { op: 'update', stepId: 's2', fields: { durationMinutes: 30 } };
    provider.script(answer([duration]), answer([duration]));
    await expect(
      patcher.propose(ctx, { routine: ROUTINE, instruction: INSTRUCTION }),
    ).rejects.toBeInstanceOf(LlmOutputInvalidError);
  });

  it('throws a typed error without the instruction after two invalid answers', async () => {
    const { provider, patcher } = await setUp();
    provider.script({ content: 'SENTINEL-INSTRUCTION' }, answer([{ op: 'remove', stepId: 's9' }]));
    const error = await patcher
      .propose(ctx, { routine: ROUTINE, instruction: INSTRUCTION })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmOutputInvalidError);
    expect(JSON.stringify(error)).not.toContain('SENTINEL');
    expect(String((error as Error).message)).not.toContain('SENTINEL');
  });

  it('refuses an empty or too long instruction before any model call', async () => {
    const { provider, patcher } = await setUp();
    for (const instruction of ['  ', 'x'.repeat(MAX_INSTRUCTION_CHARS + 1)]) {
      await expect(patcher.propose(ctx, { routine: ROUTINE, instruction })).rejects.toBeInstanceOf(
        LlmInputError,
      );
    }
    expect(provider.calls).toHaveLength(0);
  });

  it('answers the same instruction on the same routine from the cache (LLM-07)', async () => {
    const { provider, patcher } = await setUp();
    provider.script(answer([addSwim]));
    await patcher.propose(ctx, { routine: ROUTINE, instruction: INSTRUCTION });
    const again = await patcher.propose(ctx, { routine: ROUTINE, instruction: INSTRUCTION });
    expect(again.provenance.attempts).toBe(0);
    expect(again.patch.ops).toEqual([addSwim]);
    expect(provider.calls).toHaveLength(1);
  });
});

describe('checkPatchTargets', () => {
  const ids = ['s1', 's2', 's3'];

  it('accepts ops on known steps and on a step an earlier add made', () => {
    expect(
      checkPatchTargets(ids, [
        { op: 'add', afterStepId: null, step: { id: 's4', conceptId: 'a.b', label: 'X' } },
        { op: 'move', stepId: 's4', afterStepId: 's3' },
        { op: 'update', stepId: 's1', fields: { label: 'Y' } },
      ]),
    ).toEqual([]);
  });

  it('names unknown, reused and removed step IDs by path', () => {
    const issues = checkPatchTargets(ids, [
      { op: 'remove', stepId: 's2' },
      { op: 'update', stepId: 's2', fields: { label: 'Y' } },
      { op: 'add', afterStepId: 's9', step: { id: 's1', conceptId: 'a.b', label: 'X' } },
      { op: 'move', stepId: 's3', afterStepId: 's3' },
    ]);
    expect(issues.map((i) => i.path)).toEqual([
      '/ops/1/stepId',
      '/ops/2/afterStepId',
      '/ops/2/step/id',
      '/ops/3/afterStepId',
    ]);
  });

  it('refuses an add on a routine of 40 steps, also when a later op removes one (as the API)', () => {
    const forty = Array.from({ length: 40 }, (_, i) => `s${i + 1}`);
    const issues = checkPatchTargets(forty, [
      { op: 'add', afterStepId: 's1', step: { id: 's41', conceptId: 'a.b', label: 'X' } },
      { op: 'remove', stepId: 's3' },
    ]);
    expect(issues.map((i) => i.path)).toEqual(['/ops/0']);
  });

  it('refuses removing every step', () => {
    const issues = checkPatchTargets(['s1'], [{ op: 'remove', stepId: 's1' }]);
    expect(issues.map((i) => i.path)).toEqual(['/ops/0']);
  });
});

describe('edit-patch@1.0.0 examples', () => {
  it('are valid routine patches once wrapped, with step IDs that exist', async () => {
    const prompt = await loadPrompt('edit-patch', '1.0.0');
    const examples = prompt.examplesFor('nl-BE');
    expect(examples.length).toBeGreaterThan(0);
    for (const example of examples) {
      const input = example.input as { routine: PatchBaseRoutine };
      const output = example.output as { ops: Parameters<typeof checkPatchTargets>[1] };
      const patch = { schemaVersion: '1.0.0', baseRoutineId: ROUTINE.id, ops: output.ops };
      expect(validateRoutinePatch(patch).ok).toBe(true);
      expect(
        checkPatchTargets(
          input.routine.steps.map((s) => s.id),
          output.ops,
        ),
      ).toEqual([]);
      for (const op of output.ops) {
        const concept =
          op.op === 'add'
            ? op.step.conceptId
            : op.op === 'update'
              ? op.fields.conceptId
              : undefined;
        if (concept) expect(vocabulary.concepts.map((c) => c.id)).toContain(concept);
      }
    }
  });
});

describe("createRoutinePatcher (edit-patch@1.1.0, places in the parent's words)", () => {
  it('is the active edit prompt', () => {
    expect(ACTIVE_PROMPTS['edit-patch']).toBe('1.1.0');
  });

  it('turns "voor", "als laatste" and "naar boven" into afterStepId', async () => {
    const { provider, patcher } = await setUp('1.1.0');
    provider.script(
      answer([
        { op: 'move', stepId: 's3', place: { before: 's2' } },
        { op: 'add', place: { at: 'last' }, step: addSwim.step },
        { op: 'move', stepId: 's1', place: { shift: 'down' } },
      ]),
    );
    const { patch, provenance } = await patcher.propose(ctx, {
      routine: ROUTINE,
      instruction: INSTRUCTION,
    });
    // s1 s2 s3 -> s1 s3 s2 -> s1 s3 s2 s4 -> s3 s1 s2 s4
    expect(patch.ops).toEqual([
      { op: 'move', stepId: 's3', afterStepId: 's1' },
      { op: 'add', afterStepId: 's2', step: addSwim.step },
      { op: 'move', stepId: 's1', afterStepId: 's3' },
    ]);
    expect(validateRoutinePatch(patch).ok).toBe(true);
    expect(provenance).toMatchObject({ promptId: 'edit-patch@1.1.0', attempts: 1 });
  });

  it('retries once on a place that names an unknown step, by path only', async () => {
    const { provider, patcher } = await setUp('1.1.0');
    provider.script(
      answer([{ op: 'move', stepId: 's3', place: { before: 's9' } }]),
      answer([{ op: 'move', stepId: 's3', place: { at: 'first' } }]),
    );
    const { patch, provenance } = await patcher.propose(ctx, {
      routine: ROUTINE,
      instruction: INSTRUCTION,
    });
    expect(patch.ops).toEqual([{ op: 'move', stepId: 's3', afterStepId: null }]);
    expect(provenance.attempts).toBe(2);
    expect(provider.calls[1]?.messages.at(-1)?.content).toContain('/ops/0/place/before');
  });

  it('drops a time the instruction did not ask for, and retries when nothing is left', async () => {
    const { provider, patcher } = await setUp('1.1.0');
    provider.script(
      answer([{ op: 'update', stepId: 's3', fields: { time: '16:00' } }]),
      answer([
        { op: 'update', stepId: 's3', fields: { time: '16:00' } },
        { op: 'move', stepId: 's3', place: { at: 'first' } },
      ]),
    );
    const { patch, provenance } = await patcher.propose(ctx, {
      routine: ROUTINE,
      instruction: 'Zet huiswerk als eerste.',
    });
    expect(patch.ops).toEqual([{ op: 'move', stepId: 's3', afterStepId: null }]);
    expect(provenance.attempts).toBe(2);
    expect(provider.calls[1]?.messages.at(-1)?.content).toContain('/ops');
  });

  it('keeps a glued Belgian time such as 17u30 (Cursor review #86)', async () => {
    const { provider, patcher } = await setUp('1.1.0');
    provider.script(answer([{ op: 'update', stepId: 's3', fields: { time: '17:30' } }]));
    const { patch, provenance } = await patcher.propose(ctx, {
      routine: ROUTINE,
      instruction: 'Zet huiswerk op 17u30.',
    });
    expect(patch.ops).toEqual([{ op: 'update', stepId: 's3', fields: { time: '17:30' } }]);
    expect(provenance.attempts).toBe(1);
  });

  it('refuses a 1.0.0 afterStepId answer, which the 1.1.0 schema does not allow', async () => {
    const { provider, patcher } = await setUp('1.1.0');
    provider.script(answer([addSwim]), answer([addSwim]));
    await expect(
      patcher.propose(ctx, { routine: ROUTINE, instruction: INSTRUCTION }),
    ).rejects.toBeInstanceOf(LlmOutputInvalidError);
  });

  it('has examples that match its schema and resolve to valid routine patches', async () => {
    const prompt = await loadPrompt('edit-patch', '1.1.0');
    const examples = prompt.examplesFor('nl-BE');
    expect(examples.length).toBe(6);
    const schema = structuredClone(prompt.schema) as {
      $defs: { conceptId: Record<string, unknown> };
    };
    schema.$defs.conceptId['enum'] = vocabulary.concepts.map((c) => c.id);
    const validate = createSchemaValidator<{ ops: PlacedOp[] }>(
      schema as unknown as Record<string, unknown>,
    );
    for (const example of examples) {
      const input = example.input as { routine: PatchBaseRoutine };
      const checked = validate(example.output);
      expect(checked.ok).toBe(true);
      if (!checked.ok) continue;
      const ids = input.routine.steps.map((s) => s.id);
      const placed = resolvePlacements(ids, checked.value.ops);
      expect(placed.ok).toBe(true);
      if (!placed.ok) continue;
      const patch = { schemaVersion: '1.0.0', baseRoutineId: ROUTINE.id, ops: placed.ops };
      expect(validateRoutinePatch(patch).ok).toBe(true);
      expect(checkPatchTargets(ids, placed.ops)).toEqual([]);
    }
  });
});
