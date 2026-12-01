import { describe, expect, it } from 'vitest';
import { createSelfHostedProvider, DEFAULT_SELF_HOSTED_BASE_URL } from './adapters/self-hosted.js';
import { exampleThinking } from './testing/example-thinking.js';
import { readLlmCase } from './testing/llm-cases.js';
import { lukasParser } from './testing/lukas-harness.js';

// S-12 criterion 6, live half: the Lukas morning sentence against the dev model. It runs
// only when all of these hold, and is SKIPPED (not passed) otherwise, with the reason:
//   1. PICTO_LLM_LIVE_TEST=1 is set;
//   2. it runs under vitest.live.config.ts (`pnpm --filter @picto/llm test:live`), because
//      the default runner blocks every socket (ADR-0082 point 5);
//   3. PICTO_LLM_MODEL names a model and PICTO_LLM_BASE_URL is a loopback address;
//   4. the server answers GET /models within 2 s and lists that model.
// With the dev stack: `PICTO_LLM_LIVE_TEST=1 tsx infra/scripts/stack-env.ts pnpm --filter
// @picto/llm test:live`. It never pulls or installs a model.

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

/** Undefined when the dev server lists the model, else why the test cannot run. */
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

describe('Lukas morning sentence against the dev model (live, nl-001)', () => {
  it.skipIf(reason !== undefined)(
    `produces the 7 expected concepts${reason ? ` [skipped: ${reason}]` : ''}`,
    async (t) => {
      const unavailable = await modelUnavailable();
      if (unavailable) {
        t.skip(unavailable);
        return;
      }
      const evalCase = await readLlmCase('nl-BE', 'nl-001');
      const timeoutMs = 120_000;
      const parser = await lukasParser(
        createSelfHostedProvider({ baseUrl, timeoutMs, ...exampleThinking() }),
        {
          baseUrl,
          model,
          timeoutMs,
        },
      );
      const parsed = await parser.parse(
        { userId: 'live-test', locale: 'nl-BE' },
        { text: evalCase.input },
      );
      expect(parsed.steps.map((s) => s.conceptHint)).toEqual(
        evalCase.expected.steps.map((s) => s.conceptId),
      );
      expect(parsed.partOfDay).toBe(evalCase.expected.partOfDay);
      expect(parsed.provenance).toMatchObject({ modelProvider: 'self-hosted', leftEu: false });
    },
    300_000,
  );
});
