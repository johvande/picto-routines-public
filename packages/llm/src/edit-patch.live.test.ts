import { validateRoutinePatch } from '@picto/schema';
import { describe, expect, it } from 'vitest';
import { createSelfHostedProvider, DEFAULT_SELF_HOSTED_BASE_URL } from './adapters/self-hosted.js';
import { exampleThinking } from './testing/example-thinking.js';
import { testPatcher } from './testing/edit-patch-harness.js';

// S-30, live half of the edit-patch contract: "same as yesterday, but swimming after school"
// against the dev model. Same gates as lukas.live.test.ts: SKIPPED (not passed) unless
// PICTO_LLM_LIVE_TEST=1, run under `pnpm --filter @picto/llm test:live`, PICTO_LLM_MODEL set,
// a loopback PICTO_LLM_BASE_URL, and the server lists the model. It never pulls a model.

const env = process.env;
const baseUrl = (env['PICTO_LLM_BASE_URL'] || DEFAULT_SELF_HOSTED_BASE_URL).replace(/\/+$/, '');
const model = env['PICTO_LLM_MODEL'] ?? '';

function staticSkipReason(): string | undefined {
  if (env['PICTO_LLM_LIVE_TEST'] !== '1') return 'PICTO_LLM_LIVE_TEST is not 1';
  if (env['PICTO_LLM_LIVE_RUNNER'] !== '1') {
    return 'run it with pnpm --filter @picto/llm test:live; the default runner blocks the network';
  }
  if (model === '') return 'PICTO_LLM_MODEL is empty: no dev model is installed';
  const host = URL.parse(baseUrl)?.hostname ?? '';
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
    return 'PICTO_LLM_BASE_URL is not a loopback address';
  }
  return undefined;
}

async function modelUnavailable(): Promise<string | undefined> {
  try {
    const response = await fetch(`${baseUrl}/models`, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) return `the dev model server answered HTTP ${response.status}`;
    const body = (await response.json()) as { data?: { id?: unknown }[] };
    const ids = (body.data ?? []).map((m) => m.id);
    return ids.includes(model) ? undefined : 'the dev model server does not list PICTO_LLM_MODEL';
  } catch {
    return 'the dev model server did not answer';
  }
}

const reason = staticSkipReason();
const routine = {
  id: '0b6f2a7e-3c1d-4f8a-9b2e-5d4c3a2b1f01',
  title: 'Na school',
  steps: [
    { id: 's1', label: 'Naar huis', conceptId: 'travel.go-home' },
    { id: 's2', label: 'Vieruurtje', conceptId: 'meal.snack' },
    { id: 's3', label: 'Huiswerk', conceptId: 'school.homework' },
  ],
};

describe('edit-patch against the dev model (live)', () => {
  it.skipIf(reason !== undefined)(
    `adds a swimming step and leaves the others${reason ? ` [skipped: ${reason}]` : ''}`,
    async (t) => {
      const unavailable = await modelUnavailable();
      if (unavailable) {
        t.skip(unavailable);
        return;
      }
      const timeoutMs = 120_000;
      const patcher = await testPatcher(
        createSelfHostedProvider({ baseUrl, timeoutMs, ...exampleThinking() }),
        {
          baseUrl,
          model,
          timeoutMs,
        },
      );
      const { patch, provenance } = await patcher.propose(
        { userId: 'live-test', locale: 'nl-BE' },
        { routine, instruction: 'Zelfde als gisteren, maar zwemmen na school.' },
      );
      expect(validateRoutinePatch(patch).ok).toBe(true);
      expect(patch.ops.some((op) => op.op === 'add')).toBe(true);
      expect(patch.ops.every((op) => op.op === 'add')).toBe(true);
      expect(provenance).toMatchObject({ modelProvider: 'self-hosted', leftEu: false });
    },
    300_000,
  );
});
