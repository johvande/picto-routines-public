import { routineSchema, validateRoutine } from '@picto/schema';
import { describe, expect, it } from 'vitest';
import {
  LlmNoEligibleProviderError,
  LlmOutputInvalidError,
  LlmQuotaExceededError,
  LlmUnavailableError,
} from './errors.js';
import type { RouteContext, RoutedResponse, RouterRequest, LlmRouter } from './router.js';
import { completeStructured } from './structured.js';
import { ROUTINE_OUTPUT_FIXTURE } from './testing/contract.js';

// LLM-01, LLM-04: model output is validated against the shared schema; one retry with the
// validation error, then a typed LLM_OUTPUT_INVALID error.

const ctx: RouteContext = { userId: 'user-1', locale: 'nl-BE' };
const request: RouterRequest = {
  messages: [{ role: 'user', content: 'opstaan, plassen' }],
  responseSchema: { name: 'routine', schema: routineSchema as Record<string, unknown> },
};

function scriptedRouter(...replies: (string | Partial<RoutedResponse>)[]) {
  const requests: RouterRequest[] = [];
  const router: LlmRouter = {
    async complete(_ctx, req): Promise<RoutedResponse> {
      requests.push(req);
      const reply = replies.shift();
      if (reply === undefined) throw new Error('no scripted reply left');
      return {
        model: 'm',
        usage: { promptTokens: 1, completionTokens: 1 },
        provider: 'self-hosted',
        modelId: 'm',
        region: 'eu',
        leftEu: false,
        content: '',
        ...(typeof reply === 'string' ? { content: reply } : reply),
      };
    },
  };
  return { router, requests };
}

const valid = JSON.stringify(ROUTINE_OUTPUT_FIXTURE);
const invalid = JSON.stringify({
  ...(ROUTINE_OUTPUT_FIXTURE as object),
  steps: 'SENTINEL-BAD-VALUE',
});

describe('completeStructured', () => {
  it('returns the validated value after one call when the output is valid', async () => {
    const { router, requests } = scriptedRouter(valid);
    const result = await completeStructured(router, ctx, request, validateRoutine);
    expect(result.attempts).toBe(1);
    expect(result.value).toEqual(ROUTINE_OUTPUT_FIXTURE);
    expect(result.response.provider).toBe('self-hosted');
    expect(requests).toHaveLength(1);
  });

  it('retries once with the validation issues appended, then succeeds', async () => {
    const { router, requests } = scriptedRouter(invalid, valid);
    const result = await completeStructured(router, ctx, request, validateRoutine);
    expect(result.attempts).toBe(2);
    expect(validateRoutine(result.value).ok).toBe(true);

    const retry = requests[1];
    expect(retry?.responseSchema).toBe(request.responseSchema);
    expect(retry?.messages.slice(0, 1)).toEqual(request.messages);
    const feedback = retry?.messages.at(-1);
    expect(feedback?.role).toBe('user');
    expect(feedback?.content).toContain('/steps');
    expect(feedback?.content).not.toContain('SENTINEL-BAD-VALUE');
  });

  it('reports leftEu when the first attempt left the EU and the retry did not', async () => {
    const { router } = scriptedRouter(
      { content: invalid, provider: 'openai', region: 'non-eu', leftEu: true },
      valid,
    );
    const result = await completeStructured(router, ctx, request, validateRoutine);
    expect(result.response.provider).toBe('self-hosted');
    expect(result.leftEu).toBe(true);
  });

  it('reports leftEu false when no attempt left the EU', async () => {
    const { router } = scriptedRouter(invalid, valid);
    expect((await completeStructured(router, ctx, request, validateRoutine)).leftEu).toBe(false);
  });

  it.each([
    ['LlmQuotaExceededError', new LlmQuotaExceededError(new Date(0)), 'LLM_QUOTA_EXCEEDED'],
    ['LlmUnavailableError', new LlmUnavailableError([], false), 'LLM_UNAVAILABLE'],
    ['LlmNoEligibleProviderError', new LlmNoEligibleProviderError(), 'LLM_NO_ELIGIBLE_PROVIDER'],
    ['LlmOutputInvalidError', new LlmOutputInvalidError([], false), 'LLM_OUTPUT_INVALID'],
  ] as const)(
    'keeps leftEu from the first attempt when the retry throws %s',
    async (_name, thrown, code) => {
      const replies: (RoutedResponse | Error)[] = [
        {
          model: 'm',
          usage: { promptTokens: 1, completionTokens: 1 },
          provider: 'openai',
          modelId: 'm',
          region: 'non-eu',
          leftEu: true,
          content: invalid,
        },
        thrown,
      ];
      const router: LlmRouter = {
        async complete() {
          const reply = replies.shift();
          if (reply === undefined) throw new Error('no scripted reply left');
          if (reply instanceof Error) throw reply;
          return reply;
        },
      };
      const error = await completeStructured(router, ctx, request, validateRoutine).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(thrown.constructor);
      expect(error).toMatchObject({ code, leftEu: true });
    },
  );

  it('passes a failed retry through unchanged when the first attempt stayed in the EU', async () => {
    const thrown = new LlmUnavailableError([], false);
    const router: LlmRouter = {
      complete: (() => {
        let calls = 0;
        return async () => {
          calls += 1;
          if (calls === 2) throw thrown;
          return {
            model: 'm',
            usage: { promptTokens: 1, completionTokens: 1 },
            provider: 'self-hosted',
            modelId: 'm',
            region: 'eu',
            leftEu: false,
            content: invalid,
          };
        };
      })(),
    };
    await expect(completeStructured(router, ctx, request, validateRoutine)).rejects.toBe(thrown);
  });

  it('treats output that is not JSON as invalid and retries', async () => {
    const { router, requests } = scriptedRouter('Sure! Here are the steps:', valid);
    const result = await completeStructured(router, ctx, request, validateRoutine);
    expect(result.attempts).toBe(2);
    expect(requests[1]?.messages.at(-1)?.content).toContain('not valid JSON');
  });

  it('throws LLM_OUTPUT_INVALID after the second invalid output', async () => {
    const { router, requests } = scriptedRouter(invalid, 'still not json');
    const error = await completeStructured(router, ctx, request, validateRoutine).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(LlmOutputInvalidError);
    expect(error).toMatchObject({ code: 'LLM_OUTPUT_INVALID' });
    expect((error as LlmOutputInvalidError).issues).toEqual([
      { path: '/', keyword: 'json', message: 'not valid JSON' },
    ]);
    expect(requests).toHaveLength(2);
  });
});
