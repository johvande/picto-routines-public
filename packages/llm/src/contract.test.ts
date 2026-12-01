import { createAnthropicProvider } from './adapters/anthropic.js';
import { createGeminiProvider } from './adapters/gemini.js';
import type { HostedOptions } from './adapters/hosted-http.js';
import {
  createMistralProvider,
  createOpenAiProvider,
  createOpenRouterProvider,
} from './adapters/openai-compatible.js';
import { createSelfHostedProvider } from './adapters/self-hosted.js';
import chatCompletion from './adapters/fixtures/self-hosted/chat-completion.json' with { type: 'json' };
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LlmProviderError } from './errors.js';
import {
  ROUTINE_OUTPUT_FIXTURE,
  runLlmProviderContract,
  type ContractSubject,
  type SentRequest,
} from './testing/contract.js';
import { createFakeProvider } from './testing/fake-provider.js';
import { fixedResolver, recordedFetch, type FixtureReply } from './testing/recorded-fetch.js';
import type { LlmProvider, TokenUsage } from './types.js';

// ADR-0082 point 5: every adapter passes the same contract. S-13 adds its adapters here.

describe('contract fixtures', () => {
  it('keep the routine output fixture identical to the schema example it copies', () => {
    const example = new URL('../../schema/examples/nl-BE-ochtend.routine.json', import.meta.url);
    expect(ROUTINE_OUTPUT_FIXTURE).toEqual(JSON.parse(readFileSync(example, 'utf8')));
  });
});

runLlmProviderContract('self-hosted (recorded fixture)', (): ContractSubject => {
  let content = '';
  let usage: TokenUsage = { promptTokens: 1, completionTokens: 1 };
  let failure: FixtureReply | undefined;
  const rec = recordedFetch(
    () =>
      failure ?? {
        body: {
          ...chatCompletion,
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: usage.promptTokens, completion_tokens: usage.completionTokens },
        },
      },
  );
  return {
    provider: createSelfHostedProvider({ fetch: rec.fetch }),
    respondWith(next, nextUsage) {
      content = next;
      if (nextUsage) usage = nextUsage;
    },
    failNext(kind, echo) {
      failure = kind === 'http-error' ? { status: 500, body: echo } : { body: `${echo} {` };
    },
    sentRequests: () =>
      rec.calls.map((call) => {
        const body = call.body as {
          model: string;
          temperature?: number;
          seed?: number;
          response_format?: { json_schema?: { name?: string } };
        };
        return {
          model: body.model,
          temperature: body.temperature,
          seed: body.seed,
          schemaName: body.response_format?.json_schema?.name ?? null,
        };
      }),
  };
});

// S-13: the five hosted adapters against synthetic fixture bodies in their API shapes
// (see src/adapters/fixtures/*/exchanges.json; re-record before enabling, S13-1).

type Body = Record<string, unknown>;
type AnswerShape = (content: string, usage: TokenUsage, tool: string | null) => unknown;
type SentShape = (url: string, body: Body) => SentRequest;

const toolName = (body: Body, pick: (tools: Body[]) => unknown): string | null => {
  const tools = body.tools as Body[] | undefined;
  return tools ? (pick(tools) as string) : null;
};

const openAiAnswer: AnswerShape = (content, usage, tool) => ({
  id: 'contract',
  model: 'contract-model',
  choices: [
    {
      index: 0,
      finish_reason: tool ? 'tool_calls' : 'stop',
      message: tool
        ? {
            role: 'assistant',
            content: null,
            tool_calls: [
              { id: 'c1', type: 'function', function: { name: tool, arguments: content } },
            ],
          }
        : { role: 'assistant', content },
    },
  ],
  usage: { prompt_tokens: usage.promptTokens, completion_tokens: usage.completionTokens },
});

const openAiSent =
  (seedField: string): SentShape =>
  (_url, body) => ({
    model: body.model as string,
    temperature: body.temperature as number | undefined,
    seed: body[seedField] as number | undefined,
    schemaName: toolName(body, (t) => (t[0]?.function as Body | undefined)?.name),
  });

const anthropicAnswer: AnswerShape = (content, usage, tool) => ({
  id: 'contract',
  type: 'message',
  role: 'assistant',
  model: 'contract-model',
  content: tool
    ? [{ type: 'tool_use', id: 't1', name: tool, input: JSON.parse(content) as unknown }]
    : [{ type: 'text', text: content }],
  stop_reason: tool ? 'tool_use' : 'end_turn',
  usage: { input_tokens: usage.promptTokens, output_tokens: usage.completionTokens },
});

const anthropicSent: SentShape = (_url, body) => ({
  model: body.model as string,
  temperature: body.temperature as number | undefined,
  seed: undefined,
  schemaName: toolName(body, (t) => t[0]?.name),
});

const geminiAnswer: AnswerShape = (content, usage, tool) => ({
  candidates: [
    {
      index: 0,
      finishReason: 'STOP',
      content: {
        role: 'model',
        parts: tool
          ? [{ functionCall: { name: tool, args: JSON.parse(content) as unknown } }]
          : [{ text: content }],
      },
    },
  ],
  usageMetadata: {
    promptTokenCount: usage.promptTokens,
    candidatesTokenCount: usage.completionTokens,
  },
  modelVersion: 'contract-model',
});

const geminiSent: SentShape = (url, body) => {
  const config = body.generationConfig as Body;
  return {
    model: decodeURIComponent(/\/models\/([^/]+):generateContent$/.exec(url)?.[1] ?? ''),
    temperature: config.temperature as number | undefined,
    seed: config.seed as number | undefined,
    schemaName: toolName(
      body,
      (t) => (t[0]?.functionDeclarations as Body[] | undefined)?.[0]?.name,
    ),
  };
};

const HOSTED: [string, (o: HostedOptions) => LlmProvider, AnswerShape, SentShape][] = [
  ['openrouter', createOpenRouterProvider, openAiAnswer, openAiSent('seed')],
  ['openai', createOpenAiProvider, openAiAnswer, openAiSent('seed')],
  ['gemini', createGeminiProvider, geminiAnswer, geminiSent],
  ['anthropic', createAnthropicProvider, anthropicAnswer, anthropicSent],
  ['mistral', createMistralProvider, openAiAnswer, openAiSent('random_seed')],
];

for (const [name, create, answer, sent] of HOSTED) {
  runLlmProviderContract(`${name} (synthetic fixtures)`, (): ContractSubject => {
    let content = '';
    let usage: TokenUsage = { promptTokens: 1, completionTokens: 1 };
    let failure: FixtureReply | undefined;
    const rec = recordedFetch((call) => {
      if (failure) return failure;
      const body = call.body as Body;
      const tool = sent(call.url, body).schemaName;
      return { body: answer(content, usage, tool) };
    });
    return {
      provider: create({
        authEnv: 'PICTO_CONTRACT_API_KEY',
        env: { PICTO_CONTRACT_API_KEY: 'test-key-not-real' },
        fetch: rec.fetch,
        resolve: fixedResolver('203.0.113.10'),
      }),
      respondWith(next, nextUsage) {
        content = next;
        if (nextUsage) usage = nextUsage;
      },
      failNext(kind, echo) {
        failure = kind === 'http-error' ? { status: 500, body: echo } : { body: `${echo} {` };
      },
      sentRequests: () => rec.calls.map((call) => sent(call.url, call.body as Body)),
    };
  });
}

runLlmProviderContract('fake provider', (): ContractSubject => {
  const fake = createFakeProvider({ id: 'mistral', region: 'eu' });
  return {
    provider: fake,
    respondWith: (content, usage) => fake.script({ content, usage }),
    failNext: (kind) =>
      fake.script(
        new LlmProviderError('mistral', kind === 'http-error' ? 'http-error' : 'bad-response', {
          ...(kind === 'http-error' && { status: 500 }),
        }),
      ),
    sentRequests: () =>
      fake.calls.map((r) => ({
        model: r.model,
        temperature: r.temperature,
        seed: r.seed,
        schemaName: r.responseSchema?.name ?? null,
      })),
  };
});
