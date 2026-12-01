import { routineSchema, validateRoutine } from '@picto/schema';
import { describe, expect, it } from 'vitest';
import { LlmProviderError } from '../errors.js';
import { PROVIDER_IDS, type LlmProvider, type LlmRequest, type TokenUsage } from '../types.js';
import routineOutput from './fixtures/routine-output.json' with { type: 'json' };

// The one LlmProvider contract every adapter must pass (ADR-0082 point 5). Adapters run it
// against fakes or recorded fixtures, never a live endpoint. S-13 adds its five hosted
// adapters to src/contract.test.ts.

/** What the suite saw the adapter send, in provider-neutral terms. */
export interface SentRequest {
  model: string;
  temperature: number | undefined;
  seed: number | undefined;
  schemaName: string | null;
}

export interface ContractSubject {
  provider: LlmProvider;
  /** The next call answers with this content (and usage, when given). */
  respondWith(content: string, usage?: TokenUsage): void;
  /**
   * The next call fails the way the provider would: `http-error` is an HTTP 500 and
   * `malformed` a body the adapter cannot read. `echo` stands for prompt or output text
   * in that body, which must never reach the error.
   */
  failNext(kind: 'http-error' | 'malformed', echo: string): void;
  sentRequests(): SentRequest[];
}

/** A schema-valid routine (copy of the nl-BE-ochtend example) used as recorded model output. */
export const ROUTINE_OUTPUT_FIXTURE: unknown = routineOutput;

const baseRequest: LlmRequest = {
  model: 'contract-model',
  messages: [{ role: 'user', content: 'opstaan, plassen, aankleden' }],
};

export function runLlmProviderContract(name: string, makeSubject: () => ContractSubject): void {
  describe(`LlmProvider contract: ${name}`, () => {
    it('declares a known provider ID, a region and its structured output mode', () => {
      const { provider } = makeSubject();
      expect(PROVIDER_IDS).toContain(provider.id);
      expect(['eu', 'non-eu']).toContain(provider.region);
      expect(['json-schema', 'tool-calling']).toContain(provider.capabilities.structuredOutput);
      expect(typeof provider.capabilities.seed).toBe('boolean');
    });

    it('returns the model output verbatim with token counts', async () => {
      const subject = makeSubject();
      subject.respondWith('{"steps":["opstaan"]}', { promptTokens: 11, completionTokens: 3 });
      const response = await subject.provider.complete(baseRequest);
      expect(response.content).toBe('{"steps":["opstaan"]}');
      const { cacheWriteTokens, cacheReadTokens, ...counts } = response.usage;
      expect(counts).toEqual({ promptTokens: 11, completionTokens: 3 });
      // Adapters with prompt caching add cache counts; none were reported here.
      for (const cached of [cacheWriteTokens, cacheReadTokens]) {
        expect([undefined, 0]).toContain(cached);
      }
      expect(typeof response.model).toBe('string');
      expect(response.model.length).toBeGreaterThan(0);
    });

    it('sends temperature 0 by default, the requested model and the seed (LLM-07)', async () => {
      const subject = makeSubject();
      subject.respondWith('{}');
      await subject.provider.complete({ ...baseRequest, seed: 1234 });
      const [sent] = subject.sentRequests();
      expect(sent?.model).toBe('contract-model');
      expect(sent?.temperature).toBe(0);
      if (subject.provider.capabilities.seed) expect(sent?.seed).toBe(1234);
    });

    it('passes the response schema on and returns schema-valid output unchanged (LLM-04)', async () => {
      const subject = makeSubject();
      subject.respondWith(JSON.stringify(ROUTINE_OUTPUT_FIXTURE));
      const response = await subject.provider.complete({
        ...baseRequest,
        responseSchema: { name: 'routine', schema: routineSchema as Record<string, unknown> },
      });
      expect(subject.sentRequests()[0]?.schemaName).toBe('routine');
      expect(validateRoutine(JSON.parse(response.content)).ok).toBe(true);
    });

    for (const [kind, code] of [
      ['http-error', 'http-error'],
      ['malformed', 'bad-response'],
    ] as const) {
      it(`throws LlmProviderError ${code} without content on ${kind}`, async () => {
        const subject = makeSubject();
        const echo = 'CONTRACT-ECHO opstaan, plassen';
        subject.failNext(kind, echo);
        const error = await subject.provider.complete(baseRequest).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(LlmProviderError);
        expect(error).toMatchObject({ code, provider: subject.provider.id });
        expect(String((error as Error).message)).not.toContain('CONTRACT-ECHO');
        expect(String((error as Error).message)).not.toContain('opstaan');
      });
    }
  });
}
