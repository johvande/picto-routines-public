import { writeFile } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import { createSelfHostedProvider, DEFAULT_SELF_HOSTED_BASE_URL } from './adapters/self-hosted.js';
import { exampleThinking } from './testing/example-thinking.js';
import { ACTIVE_PROMPTS, loadPrompt } from './prompts.js';
import { testPatcher } from './testing/edit-patch-harness.js';
import {
  formatRows,
  readEditCases,
  scoreCase,
  summarise,
  type CaseScore,
} from './testing/edit-eval.js';

// S30-2 / S-31 seed: the Dutch edit eval (evals/edit/nl-BE/cases.jsonl) against the dev model.
// Same gates as edit-patch.live.test.ts: SKIPPED unless PICTO_LLM_LIVE_TEST=1, run under
// `pnpm --filter @picto/llm test:live`, PICTO_LLM_MODEL set and a loopback PICTO_LLM_BASE_URL.
// PICTO_EDIT_EVAL_PROMPT picks the edit-patch version (default: the active one) and
// PICTO_EDIT_EVAL_REPORT writes the scores as JSON. No thresholds are signed yet (S-31): the
// move cases are asserted one by one, every other category is reported only.

const env = process.env;
const baseUrl = (env['PICTO_LLM_BASE_URL'] || DEFAULT_SELF_HOSTED_BASE_URL).replace(/\/+$/, '');
const model = env['PICTO_LLM_MODEL'] ?? '';
const version = env['PICTO_EDIT_EVAL_PROMPT'] || ACTIVE_PROMPTS['edit-patch'];

function skipReason(): string | undefined {
  if (env['PICTO_LLM_LIVE_TEST'] !== '1') return 'PICTO_LLM_LIVE_TEST is not 1';
  if (env['PICTO_LLM_LIVE_RUNNER'] !== '1') return 'run it with pnpm --filter @picto/llm test:live';
  if (model === '') return 'PICTO_LLM_MODEL is empty';
  const host = URL.parse(baseUrl)?.hostname ?? '';
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return 'base URL is not loopback';
  return undefined;
}

const reason = skipReason();
const cases =
  reason === undefined
    ? await readEditCases('nl-BE', process.env['PICTO_EDIT_EVAL_SET'] ?? 'cases')
    : [];
const scores: CaseScore[] = [];
const answers: Record<string, unknown> = {};
const timeoutMs = 120_000;
const patcher =
  reason === undefined
    ? await testPatcher(
        createSelfHostedProvider({ baseUrl, timeoutMs, ...exampleThinking() }),
        { baseUrl, model, timeoutMs },
        undefined,
        await loadPrompt('edit-patch', version),
      )
    : undefined;

describe.skipIf(reason !== undefined)(`edit eval nl-BE, edit-patch@${version} (live)`, () => {
  for (const c of cases) {
    it(`${c.id} ${c.category}${c.phrasing ? `:${c.phrasing}` : ''}`, async () => {
      let ops;
      try {
        const { patch } = await patcher!.propose(
          { userId: `eval-${c.id}`, locale: 'nl-BE' },
          {
            routine: { id: '0b6f2a7e-3c1d-4f8a-9b2e-5d4c3a2b1f01', ...c.routine },
            instruction: c.instruction,
          },
        );
        ops = patch.ops;
      } catch {
        ops = undefined;
      }
      const score = scoreCase(c, ops);
      scores.push(score);
      answers[c.id] = ops ?? 'invalid';
      if (c.category === 'move') expect(score.outcome).toBe(true);
    }, 300_000);
  }

  afterAll(async () => {
    const rows = summarise(scores);
    console.log(`\nedit-patch@${version}, ${model}\n${formatRows(rows)}`);
    const report = env['PICTO_EDIT_EVAL_REPORT'];
    if (report) {
      await writeFile(
        report,
        `${JSON.stringify({ version, model, rows, scores, answers }, null, 2)}\n`,
      );
    }
  });
});
