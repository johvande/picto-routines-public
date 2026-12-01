import { validateRoutine } from '@picto/schema';
import { describe, expect, it } from 'vitest';
import { assembleRoutine } from './assemble.js';
import { createFakeProvider } from './testing/fake-provider.js';
import { createFakeStepMatcher } from './testing/fake-step-matcher.js';
import lukas from './testing/fixtures/lukas-synthetic.json' with { type: 'json' };
import { readLlmCase } from './testing/llm-cases.js';
import { lukasParser } from './testing/lukas-harness.js';

// S-12 criterion 6, contract half: the Lukas morning sentence (docs/evals.md, case nl-001)
// through the real harness, router and prompts, with SYNTHETIC model answers (hand-written,
// not recorded). It proves the pipeline keeps the 7 concepts end to end; it says nothing
// about model quality. The live half is lukas.live.test.ts.

describe('Lukas morning sentence (synthetic contract, nl-001)', () => {
  it('is marked synthetic and not recorded', () => {
    expect(lukas._fixture).toMatchObject({ synthetic: true, recorded: false });
  });

  it('produces the 7 expected concepts, in order, and a valid routine', async () => {
    const evalCase = await readLlmCase('nl-BE', 'nl-001');
    const provider = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    provider.script(
      { content: JSON.stringify(lukas.parseSteps) },
      { content: JSON.stringify(lukas.localiseLabels) },
    );
    const parser = await lukasParser(provider, {
      baseUrl: 'http://127.0.0.1:51434/v1',
      model: 'dev-llm-placeholder',
      timeoutMs: 1000,
    });

    const parsed = await parser.parse(
      { userId: 'acct-lukas', locale: 'nl-BE' },
      { text: evalCase.input },
    );
    const expected = evalCase.expected.steps.map((s) => s.conceptId);
    expect(expected).toHaveLength(7);
    expect(parsed.steps.map((s) => s.conceptHint)).toEqual(expected);
    expect(parsed.partOfDay).toBe(evalCase.expected.partOfDay);

    const { routine, labelFlags } = await assembleRoutine(parsed, {
      matcher: createFakeStepMatcher(),
      childId: '0b5c8d1e-6f7a-4b8c-9d0e-1f2a3b4c5d6e',
      accountId: '1c6d9e2f-7a8b-4c9d-8e1f-2a3b4c5d6e7f',
      setId: 'test-set',
      inputMode: 'text',
      paper: { size: 'A4', orientation: 'portrait' },
    });
    expect(validateRoutine(routine).ok).toBe(true);
    expect(routine.steps.map((s) => s.conceptId)).toEqual(expected);
    expect(routine.steps.map((s) => s.label)).toEqual(lukas.localiseLabels.labels);
    expect(routine.provenance).toEqual({
      inputMode: 'text',
      promptId: 'parse-steps@1.1.0',
      modelProvider: 'self-hosted',
      modelId: 'dev-llm-placeholder',
      leftEu: false,
    });
    expect(labelFlags).toEqual([]);
    // The child's name is in the input but never in what the model is asked to output.
    expect(JSON.stringify(parsed.steps)).not.toContain('Lukas');
  });

  it('gives stage 1 the nl-BE words of daily.get-up and daily.wake-up (S12-1)', async () => {
    const evalCase = await readLlmCase('nl-BE', 'nl-001');
    const provider = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    provider.script(
      { content: JSON.stringify(lukas.parseSteps) },
      { content: JSON.stringify(lukas.localiseLabels) },
    );
    const parser = await lukasParser(provider, {
      baseUrl: 'http://127.0.0.1:51434/v1',
      model: 'dev-llm-placeholder',
      timeoutMs: 1000,
    });
    await parser.parse({ userId: 'acct-lukas', locale: 'nl-BE' }, { text: evalCase.input });
    const system = provider.calls[0]?.messages[0]?.content ?? '';
    expect(system).toContain('daily.get-up = "Get up" | nl-BE: "Opstaan", "uit bed komen"');
    expect(system).toContain('daily.wake-up = "Wake up" | nl-BE: "Wakker worden", "ontwaken"');
  });

  it('maps "opstaan" to daily.get-up when the model picks daily.wake-up (live failure)', async () => {
    const evalCase = await readLlmCase('nl-BE', 'nl-001');
    const provider = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const answer = {
      ...lukas.parseSteps,
      steps: [lukas.liveFailureStep0, ...lukas.parseSteps.steps.slice(1)],
    };
    provider.script(
      { content: JSON.stringify(answer) },
      { content: JSON.stringify(lukas.localiseLabels) },
    );
    const parser = await lukasParser(provider, {
      baseUrl: 'http://127.0.0.1:51434/v1',
      model: 'dev-llm-placeholder',
      timeoutMs: 1000,
    });
    const parsed = await parser.parse(
      { userId: 'acct-lukas', locale: 'nl-BE' },
      { text: evalCase.input },
    );
    expect(parsed.steps.map((s) => s.conceptHint)).toEqual(
      evalCase.expected.steps.map((s) => s.conceptId),
    );
    expect(parsed.steps[0]).toMatchObject({ intent: 'get up', hintSource: 'locale-term' });
    // Stage 2 is asked to label "get up", not "wake up".
    const stage2 = provider.calls[1]?.messages.at(-1)?.content ?? '';
    expect(JSON.parse(stage2).steps[0]).toEqual({ intent: 'get up' });
  });
});
