import { LlmProviderError } from '../errors.js';
import type { LlmProvider, LlmRequest, LlmResponse } from '../types.js';
import {
  ADAPTER_REGIONS,
  DEFAULT_HOSTED_TIMEOUT_MS,
  hostedBaseUrl,
  isObj,
  postJson,
  readApiKey,
  systemText,
  transportOptions,
  type HostedOptions,
} from './hosted-http.js';
import { TOOL_DESCRIPTION } from './openai-compatible.js';
import {
  applyPromptCache,
  DEFAULT_PROMPT_CACHE,
  parseAnthropicUsage,
  type AnthropicTool,
} from './prompt-cache.js';

// Anthropic Messages API (LLM-02). Structured output: one tool whose input schema is the
// shared schema, forced with tool_choice (LLM-04). The API has no seed parameter, so the
// adapter declares `seed: false` (LLM-07). Non-EU: used only after the PRV-04 opt-in.
// Prompt caching (llm-harness-spec section 6): one marker on the last few-shot message or
// the system block, never on user input. promptTokens is the total input, cache included.

export const ANTHROPIC_API_VERSION = '2023-06-01';
/** The API requires max_tokens. Placeholder until the harness sets one per prompt (S13-6). */
export const ANTHROPIC_DEFAULT_MAX_TOKENS = 4096;

/**
 * Current Claude models (Opus 4.7 and later, Sonnet 5 and later, Haiku 5 and later, Fable and
 * Mythos) refuse sampling parameters with HTTP 400, and the newest refuse a forced
 * tool_choice. For them the adapter sends no temperature, lets the model choose the tool
 * (`auto`, with an instruction in the system text), asks for low effort and leaves room for
 * thinking in max_tokens (ADR-0089). Older and unknown model IDs keep the earlier body.
 */
const CURRENT_MODEL = /^claude-(?:opus-4-[78]|opus-5|sonnet-5|haiku-5|fable-5|mythos-5)(?:$|[-@])/;
export const isCurrentClaudeModel = (model: string): boolean => CURRENT_MODEL.test(model);

/** Models that take the server-side refusal fallback (`fallbacks: "default"`, beta). */
const FALLBACK_MODEL = /^claude-(?:opus-5|sonnet-5-5|fable-5-[12])(?:$|[-@])/;
export const ANTHROPIC_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/**
 * Floor for max_tokens on current models: thinking counts toward it, and only generated
 * tokens are billed, so a roomy cap costs nothing extra.
 */
export const ANTHROPIC_CURRENT_MIN_MAX_TOKENS = 16_000;

/** Effort for the structured stages: short extraction work, so the lowest level. */
export const ANTHROPIC_EFFORT = 'low';

/** Appended to the system text when the tool is not forced. */
export const toolInstruction = (name: string) =>
  `Answer only by calling the tool "${name}" once, with the arguments shown in the example answers. Do not answer in text.`;

/**
 * The text as one JSON object (optionally in a ```json fence), re-serialised; null otherwise.
 * Used only when a current Claude model answers in text instead of calling the tool.
 */
export function jsonObjectText(text: string): string | null {
  const fenced = /^\s*```(?:json)?\s*\n([\s\S]*?)\n?```\s*$/.exec(text);
  const candidate = (fenced?.[1] ?? text).trim();
  if (!candidate.startsWith('{')) return null;
  try {
    const value: unknown = JSON.parse(candidate);
    return isObj(value) ? JSON.stringify(value) : null;
  } catch {
    return null;
  }
}

export function createAnthropicProvider(options: HostedOptions): LlmProvider {
  const baseUrl = hostedBaseUrl('anthropic', options);
  const fail = (code: LlmProviderError['code']) => new LlmProviderError('anthropic', code);
  const promptCache = options.promptCache ?? DEFAULT_PROMPT_CACHE;

  async function complete(
    request: LlmRequest,
    callOptions: { signal?: AbortSignal } = {},
  ): Promise<LlmResponse> {
    const key = readApiKey('anthropic', options.authEnv, options.env, options.apiKey);
    const current = isCurrentClaudeModel(request.model);

    const schema = request.responseSchema;
    const tools: AnthropicTool[] | undefined = schema && [
      { name: schema.name, description: TOOL_DESCRIPTION, input_schema: schema.schema },
    ];
    const system = systemText(request.messages);
    const cached = applyPromptCache(
      request.model,
      {
        tools,
        system:
          current && schema
            ? [system, toolInstruction(schema.name)].filter((t) => t !== undefined).join('\n\n')
            : system,
        messages: request.messages
          .filter((m) => m.role !== 'system')
          .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content })),
        fewShotMessages: request.fewShotMessages ?? 0,
      },
      promptCache,
    );

    // Key order as before caching, so a body without a marker is byte-identical.
    const body: Record<string, unknown> = { model: request.model };
    if (cached.system !== undefined) body.system = cached.system;
    body.messages = cached.messages;
    const maxTokens = request.maxTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS;
    if (current) {
      body.max_tokens = Math.max(maxTokens, ANTHROPIC_CURRENT_MIN_MAX_TOKENS);
      body.output_config = { effort: ANTHROPIC_EFFORT };
    } else {
      body.temperature = request.temperature ?? 0;
      body.max_tokens = maxTokens;
    }
    if (schema && tools) {
      body.tools = tools;
      body.tool_choice = current ? { type: 'auto' } : { type: 'tool', name: schema.name };
    }
    const fallback = FALLBACK_MODEL.test(request.model);
    if (fallback) body.fallbacks = 'default';

    const parsed = await postJson({
      provider: 'anthropic',
      url: `${baseUrl}/v1/messages`,
      headers: {
        'x-api-key': key,
        'anthropic-version': ANTHROPIC_API_VERSION,
        ...(fallback && { 'anthropic-beta': ANTHROPIC_FALLBACK_BETA }),
      },
      body,
      timeoutMs: options.timeoutMs ?? DEFAULT_HOSTED_TIMEOUT_MS,
      ...(callOptions.signal && { signal: callOptions.signal }),
      ...transportOptions(options),
    });
    if (!isObj(parsed) || !Array.isArray(parsed.content)) throw fail('bad-response');
    const blocks = (parsed.content as unknown[]).filter(isObj);

    let content: string;
    if (schema) {
      // A refusal (stop_reason "refusal") is a bad response. Current models get tool_choice
      // auto, and the few-shot examples are plain assistant JSON, so a current model may
      // answer with that JSON as text instead of the tool call: accept one JSON object then.
      // The harness validates it against the schema like any tool input.
      const use = blocks.find((b) => b.type === 'tool_use' && b.name === schema.name);
      if (use && isObj(use.input)) {
        content = JSON.stringify(use.input);
      } else if (current && parsed.stop_reason !== 'refusal') {
        const answer = jsonObjectText(
          blocks
            .filter((b) => b.type === 'text' && typeof b.text === 'string')
            .map((b) => b.text as string)
            .join(''),
        );
        if (answer === null) throw fail('bad-response');
        content = answer;
      } else {
        throw fail('bad-response');
      }
    } else {
      const texts = blocks.filter((b) => b.type === 'text' && typeof b.text === 'string');
      if (texts.length === 0) throw fail('bad-response');
      content = texts.map((b) => b.text as string).join('');
    }

    return {
      content,
      model: typeof parsed.model === 'string' && parsed.model ? parsed.model : request.model,
      usage: parseAnthropicUsage(isObj(parsed.usage) ? parsed.usage : {}),
    };
  }

  return {
    id: 'anthropic',
    region: ADAPTER_REGIONS.anthropic,
    capabilities: { structuredOutput: 'tool-calling', seed: false },
    complete,
  };
}
