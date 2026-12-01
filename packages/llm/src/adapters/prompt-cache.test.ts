import { describe, expect, it } from 'vitest';
import { fixedResolver, recordedFetch } from '../testing/recorded-fetch.js';
import type { LlmRequest } from '../types.js';
import {
  ANTHROPIC_CURRENT_MIN_MAX_TOKENS,
  createAnthropicProvider,
  isCurrentClaudeModel,
  toolInstruction,
} from './anthropic.js';
import anthropicFx from './fixtures/anthropic/exchanges.json' with { type: 'json' };
import type { HostedOptions } from './hosted-http.js';
import {
  applyPromptCache,
  cachedInputUnits,
  countBreakpoints,
  DEFAULT_PROMPT_CACHE,
  estimateTokens,
  MAX_CACHE_BREAKPOINTS,
  minCacheableTokens,
  parseAnthropicUsage,
  UNKNOWN_MODEL_MIN_TOKENS,
  type AnthropicMessage,
  type AnthropicTool,
} from './prompt-cache.js';

// Anthropic prompt caching (llm-harness-spec section 6). Pure helper tests, then the adapter
// with a recorded fetch. No network.

const SONNET = 'claude-sonnet-5-5';
/** About 750 estimated tokens: above the 512 minimum of Sonnet 5.5, below 1024. */
const LONG_SYSTEM = 'Splits de routine in stappen. '.repeat(100);
const USER = 'USER-INPUT Ochtend voor Lukas: opstaan, plassen';
const tools: AnthropicTool[] = [
  { name: 'parse_steps', description: 'Return the structured result.', input_schema: {} },
];
const examples: AnthropicMessage[] = [
  { role: 'user', content: '{"text":"opstaan"}' },
  { role: 'assistant', content: '{"steps":["opstaan"]}' },
  { role: 'user', content: '{"text":"jas aan"}' },
  { role: 'assistant', content: '{"steps":["jas aan"]}' },
];
const user: AnthropicMessage = { role: 'user', content: USER };

const on = DEFAULT_PROMPT_CACHE;
const textOf = (m: AnthropicMessage | undefined) =>
  typeof m?.content === 'string' ? m.content : m?.content.map((b) => b.text).join('');

describe('minCacheableTokens', () => {
  it('maps model families, dated snapshots and unknown models', () => {
    expect(minCacheableTokens('claude-sonnet-5-5')).toBe(512);
    expect(minCacheableTokens('claude-opus-5-5')).toBe(512);
    expect(minCacheableTokens('claude-opus-5')).toBe(512);
    expect(minCacheableTokens('claude-sonnet-5')).toBe(1024);
    expect(minCacheableTokens('claude-opus-4-7')).toBe(2048);
    expect(minCacheableTokens('claude-haiku-4-5-20251001')).toBe(4096);
    expect(minCacheableTokens('claude-sonnet-4-6@20260101')).toBe(1024);
    expect(minCacheableTokens('claude-sonnet-4-5')).toBe(1024);
    expect(minCacheableTokens('claude-sonnet-4')).toBe(1024);
    expect(minCacheableTokens('claude-opus-4')).toBe(1024);
    expect(minCacheableTokens('claude-3-5-haiku')).toBe(2048);
    expect(minCacheableTokens('placeholder-model')).toBe(UNKNOWN_MODEL_MIN_TOKENS);
    // A minor version not in the table is unknown, not its parent family.
    expect(minCacheableTokens('claude-sonnet-5-7')).toBe(UNKNOWN_MODEL_MIN_TOKENS);
    expect(minCacheableTokens('claude-opus-5-20260101')).toBe(512);
  });

  it('estimates tokens low: characters divided by 4, rounded down', () => {
    expect(estimateTokens(2047)).toBe(511);
    expect(estimateTokens(2048)).toBe(512);
  });
});

describe('applyPromptCache', () => {
  it('marks the last few-shot message, not the system or the user message', () => {
    const out = applyPromptCache(
      SONNET,
      { tools, system: LONG_SYSTEM, messages: [...examples, user], fewShotMessages: 4 },
      on,
    );
    expect(out.breakpoints).toBe(1);
    expect(out.system).toBe(LONG_SYSTEM);
    expect(out.messages[3]).toEqual({
      role: 'assistant',
      content: [
        { type: 'text', text: '{"steps":["jas aan"]}', cache_control: { type: 'ephemeral' } },
      ],
    });
    expect(out.messages.slice(0, 3)).toEqual(examples.slice(0, 3));
    expect(out.messages[4]).toEqual(user);
    expect(countBreakpoints(out)).toBe(1);
  });

  it('marks the system block, sent as a text block array, when there are no examples', () => {
    const out = applyPromptCache(
      SONNET,
      { tools, system: LONG_SYSTEM, messages: [user], fewShotMessages: 0 },
      on,
    );
    expect(out.system).toEqual([
      { type: 'text', text: LONG_SYSTEM, cache_control: { type: 'ephemeral' } },
    ]);
    expect(out.messages).toEqual([user]);
  });

  it('uses the 1h form when configured', () => {
    const out = applyPromptCache(
      SONNET,
      { tools, system: LONG_SYSTEM, messages: [user], fewShotMessages: 0 },
      { enabled: true, ttl: '1h' },
    );
    expect(out.system).toEqual([
      { type: 'text', text: LONG_SYSTEM, cache_control: { type: 'ephemeral', ttl: '1h' } },
    ]);
  });

  it('changes nothing when disabled', () => {
    const parts = { tools, system: LONG_SYSTEM, messages: [...examples, user], fewShotMessages: 4 };
    const out = applyPromptCache(SONNET, parts, { enabled: false, ttl: '5m' });
    expect(out).toEqual({ system: LONG_SYSTEM, messages: parts.messages, breakpoints: 0 });
  });

  it('changes nothing below the model minimum', () => {
    const tiny = { tools, system: 'Split.', messages: [...examples, user], fewShotMessages: 4 };
    expect(applyPromptCache(SONNET, tiny, on).breakpoints).toBe(0);
    // About 750 tokens: enough for Sonnet 5.5, not for a 4096 minimum or an unknown model.
    const long = { ...tiny, system: LONG_SYSTEM };
    expect(applyPromptCache(SONNET, long, on).breakpoints).toBe(1);
    expect(applyPromptCache('claude-haiku-4-5', long, on).breakpoints).toBe(0);
    expect(applyPromptCache('placeholder-model', long, on)).toEqual({
      system: LONG_SYSTEM,
      messages: long.messages,
      breakpoints: 0,
    });
  });

  it('counts tools and examples toward the minimum', () => {
    const bigTools: AnthropicTool[] = [
      { name: 'parse_steps', description: 'd', input_schema: { pad: 'x'.repeat(1400) } },
    ];
    const bigExamples: AnthropicMessage[] = [
      { role: 'user', content: 'u'.repeat(400) },
      { role: 'assistant', content: 'a'.repeat(400) },
    ];
    const parts = { system: 'Split.', messages: [...bigExamples, user], fewShotMessages: 2 };
    expect(applyPromptCache(SONNET, { ...parts, tools: undefined }, on).breakpoints).toBe(0);
    expect(applyPromptCache(SONNET, { ...parts, tools: bigTools }, on).breakpoints).toBe(1);
  });

  it('never marks the final message, even when the few-shot count claims it', () => {
    const messages = [...examples, user];
    const out = applyPromptCache(
      SONNET,
      { tools, system: LONG_SYSTEM, messages, fewShotMessages: 99 },
      on,
    );
    expect(out.messages[4]).toEqual(user);
    expect(out.messages[3]?.content).toEqual([
      expect.objectContaining({ cache_control: { type: 'ephemeral' } }),
    ]);
  });

  it('never marks user input on a schema retry (two user messages at the end)', () => {
    const retry: AnthropicMessage = { role: 'user', content: 'Answer again with only JSON.' };
    const out = applyPromptCache(
      SONNET,
      { tools, system: LONG_SYSTEM, messages: [...examples, user, retry], fewShotMessages: 4 },
      on,
    );
    expect(out.messages[4]).toEqual(user);
    expect(out.messages[5]).toEqual(retry);
    expect(countBreakpoints(out)).toBe(1);
    expect(textOf(out.messages[3])).toBe('{"steps":["jas aan"]}');
  });

  it('places at most the API limit of breakpoints', () => {
    for (const fewShotMessages of [0, 1, 2, 3, 4]) {
      const out = applyPromptCache(
        SONNET,
        { tools, system: LONG_SYSTEM, messages: [...examples, user], fewShotMessages },
        { enabled: true, ttl: '1h' },
      );
      expect(countBreakpoints(out)).toBeLessThanOrEqual(MAX_CACHE_BREAKPOINTS);
      expect(countBreakpoints(out)).toBe(1);
    }
  });

  it('does nothing without a system block or examples', () => {
    const out = applyPromptCache(
      SONNET,
      { tools, system: undefined, messages: [user], fewShotMessages: 0 },
      on,
    );
    expect(out.breakpoints).toBe(0);
  });
});

describe('parseAnthropicUsage', () => {
  it('adds cache writes and reads to the input total', () => {
    expect(
      parseAnthropicUsage({
        input_tokens: 14,
        cache_creation_input_tokens: 100,
        cache_read_input_tokens: 2811,
        output_tokens: 12,
      }),
    ).toEqual({
      promptTokens: 2925,
      completionTokens: 12,
      cacheWriteTokens: 100,
      cacheReadTokens: 2811,
    });
  });

  it('treats missing cache fields as 0', () => {
    expect(parseAnthropicUsage({ input_tokens: 61, output_tokens: 12 })).toEqual({
      promptTokens: 61,
      completionTokens: 12,
      cacheWriteTokens: 0,
      cacheReadTokens: 0,
    });
  });

  it('reports unknown counts as null when input or output is missing', () => {
    expect(parseAnthropicUsage({ cache_read_input_tokens: 'many' })).toEqual({
      promptTokens: null,
      completionTokens: null,
      cacheWriteTokens: 0,
      cacheReadTokens: 0,
    });
  });
});

describe('cachedInputUnits', () => {
  it('prices writes and reads with the multipliers', () => {
    const usage = { promptTokens: 2914, cacheWriteTokens: 0, cacheReadTokens: 2800 };
    // 114 uncached plus 2800 reads at 0.05x on Sonnet 5.5.
    expect(cachedInputUnits(SONNET, usage, '5m')).toBeCloseTo(254);
    // 0.1x on other models.
    expect(cachedInputUnits('claude-sonnet-5', usage, '5m')).toBeCloseTo(394);
    const write = { promptTokens: 2914, cacheWriteTokens: 2800, cacheReadTokens: 0 };
    expect(cachedInputUnits(SONNET, write, '5m')).toBeCloseTo(114 + 3500);
    expect(cachedInputUnits(SONNET, write, '1h')).toBeCloseTo(114 + 5600);
  });
});

describe('anthropic adapter with prompt caching', () => {
  const KEY = 'test-key-not-real';
  const AUTH_ENV = 'PICTO_TEST_PROVIDER_API_KEY';
  const make = (fetchImpl: typeof fetch, extra: Partial<HostedOptions> = {}) =>
    createAnthropicProvider({
      authEnv: AUTH_ENV,
      env: { [AUTH_ENV]: KEY },
      fetch: fetchImpl,
      resolve: fixedResolver('203.0.113.10'),
      ...extra,
    });
  const schema = { type: 'object', properties: { steps: { type: 'array' } } };
  const request = (model: string, system: string, fewShot: boolean): LlmRequest => ({
    model,
    messages: [
      { role: 'system', content: system },
      ...(fewShot ? examples.map((m) => ({ role: m.role, content: textOf(m) ?? '' })) : []),
      { role: 'user', content: USER },
    ],
    responseSchema: { name: 'parse_steps', schema },
    temperature: 0,
    maxTokens: 512,
    ...(fewShot && { fewShotMessages: examples.length }),
  });
  const send = async (req: LlmRequest, extra: Partial<HostedOptions> = {}) => {
    const rec = recordedFetch({ body: anthropicFx.toolCall.body });
    await make(rec.fetch, extra).complete(req);
    return rec.calls[0]?.body as Record<string, unknown>;
  };

  /** The body the adapter sends without caching: the current-model shape (ADR-0089) or the earlier one. */
  const legacyBody = (req: LlmRequest) => {
    const system = req.messages.find((m) => m.role === 'system')?.content;
    const tools = [
      { name: 'parse_steps', description: 'Return the structured result.', input_schema: schema },
    ];
    const messages = req.messages.filter((m) => m.role !== 'system');
    return isCurrentClaudeModel(req.model)
      ? {
          model: req.model,
          system: `${system}\n\n${toolInstruction('parse_steps')}`,
          messages,
          max_tokens: ANTHROPIC_CURRENT_MIN_MAX_TOKENS,
          output_config: { effort: 'low' },
          tools,
          tool_choice: { type: 'auto' },
          ...(req.model.startsWith('claude-sonnet-5-5') && { fallbacks: 'default' }),
        }
      : {
          model: req.model,
          system,
          messages,
          temperature: 0,
          max_tokens: 512,
          tools,
          tool_choice: { type: 'tool', name: 'parse_steps' },
        };
  };
  const systemWithTool = `${LONG_SYSTEM}\n\n${toolInstruction('parse_steps')}`;

  it('sends a byte-identical body when disabled', async () => {
    const req = request(SONNET, LONG_SYSTEM, true);
    const body = await send(req, { promptCache: { enabled: false, ttl: '5m' } });
    expect(JSON.stringify(body)).toBe(JSON.stringify(legacyBody(req)));
  });

  it('sends a byte-identical body when the prefix is below the minimum', async () => {
    for (const req of [
      request(SONNET, 'Split.', true),
      request('claude-haiku-4-5', LONG_SYSTEM, true),
    ]) {
      expect(JSON.stringify(await send(req))).toBe(JSON.stringify(legacyBody(req)));
    }
  });

  it('caches tools, system and examples by default, never the user message', async () => {
    const body = await send(request(SONNET, LONG_SYSTEM, true));
    expect(body.system).toBe(systemWithTool);
    const messages = body.messages as AnthropicMessage[];
    expect(messages[3]?.content).toEqual([
      { type: 'text', text: '{"steps":["jas aan"]}', cache_control: { type: 'ephemeral' } },
    ]);
    expect(messages[4]).toEqual({ role: 'user', content: USER });
    expect(JSON.stringify(body).match(/cache_control/g)).toHaveLength(1);
  });

  it('marks the system block when the request has no few-shot count', async () => {
    const body = await send(request(SONNET, LONG_SYSTEM, false), {
      promptCache: { enabled: true, ttl: '1h' },
    });
    expect(body.system).toEqual([
      { type: 'text', text: systemWithTool, cache_control: { type: 'ephemeral', ttl: '1h' } },
    ]);
    expect(body.messages).toEqual([{ role: 'user', content: USER }]);
  });

  it('returns total input with cache counts from a cached answer', async () => {
    const rec = recordedFetch({ body: anthropicFx.cachedToolCall.body });
    const response = await make(rec.fetch).complete(request(SONNET, LONG_SYSTEM, true));
    expect(response.usage).toEqual({
      promptTokens: 14 + 2811,
      completionTokens: 12,
      cacheWriteTokens: 0,
      cacheReadTokens: 2811,
    });
  });
});
