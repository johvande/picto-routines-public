import { LlmProviderError } from '../errors.js';
import type { LlmProvider, LlmRequest, LlmResponse, ProviderId } from '../types.js';
import {
  ADAPTER_REGIONS,
  DEFAULT_HOSTED_TIMEOUT_MS,
  hostedBaseUrl,
  isObj,
  postJson,
  readApiKey,
  tokenCount,
  transportOptions,
  type HostedOptions,
} from './hosted-http.js';

// Hosted adapters that speak the OpenAI Chat Completions shape: OpenAI, OpenRouter and
// Mistral (LLM-02). Structured output uses tool calling with the shared schema as the
// function parameters and a forced tool choice (LLM-04); callers still validate. The
// dialects differ in the seed and token limit fields, extra body fields and endpoint
// (HOSTED_BASE_URLS in endpoints.ts).

/** Tool description sent with the shared schema. Fixed text, no user content. */
export const TOOL_DESCRIPTION = 'Return the structured result.';

interface Dialect {
  id: Extract<ProviderId, 'openai' | 'openrouter' | 'mistral' | 'xai'>;
  /** Undefined: the dialect sends no seed. */
  seedField?: 'seed' | 'random_seed';
  /** Undefined: the dialect sends no token limit. */
  maxTokensField?: 'max_tokens' | 'max_completion_tokens';
  /** False: the dialect sends no temperature. */
  temperature?: boolean;
  toolChoice: (name: string) => unknown;
  /** Fixed, content-free fields added to every request. */
  extraBody?: Record<string, unknown>;
}

const forcedFunction = (name: string) => ({ type: 'function', function: { name } });

const OPENAI: Dialect = {
  id: 'openai',
  seedField: 'seed',
  maxTokensField: 'max_completion_tokens',
  toolChoice: forcedFunction,
};

const OPENROUTER: Dialect = {
  id: 'openrouter',
  seedField: 'seed',
  maxTokensField: 'max_tokens',
  toolChoice: forcedFunction,
  // Route only to upstream providers that do not store or train on prompts, and that honour
  // every parameter sent (tool choice, seed), instead of silently dropping one (S13-5).
  extraBody: { provider: { data_collection: 'deny', require_parameters: true } },
};

const MISTRAL: Dialect = {
  id: 'mistral',
  seedField: 'random_seed',
  maxTokensField: 'max_tokens',
  // The named function form forces exactly this tool (S-13 review).
  toolChoice: forcedFunction,
};

const XAI: Dialect = {
  id: 'xai',
  // Grok 4.x are reasoning models: xAI documents no seed, refuses stop and penalties, and
  // reasoning tokens are billed as output, so the dialect sends no sampling fields and no
  // token limit, asks for low reasoning effort and requires the one tool (ADR-0089).
  temperature: false,
  toolChoice: () => 'required',
  extraBody: { reasoning_effort: 'low' },
};

function createOpenAiCompatible(dialect: Dialect, options: HostedOptions): LlmProvider {
  const baseUrl = hostedBaseUrl(dialect.id, options);
  const fail = (code: LlmProviderError['code'], status?: number) =>
    new LlmProviderError(dialect.id, code, status === undefined ? {} : { status });

  async function complete(
    request: LlmRequest,
    callOptions: { signal?: AbortSignal } = {},
  ): Promise<LlmResponse> {
    const key = readApiKey(dialect.id, options.authEnv, options.env, options.apiKey);

    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages,
    };
    if (dialect.temperature !== false) body.temperature = request.temperature ?? 0;
    if (request.seed !== undefined && dialect.seedField) body[dialect.seedField] = request.seed;
    if (request.maxTokens !== undefined && dialect.maxTokensField) {
      body[dialect.maxTokensField] = request.maxTokens;
    }
    if (dialect.extraBody) Object.assign(body, dialect.extraBody);
    const schema = request.responseSchema;
    if (schema) {
      body.tools = [
        {
          type: 'function',
          function: { name: schema.name, description: TOOL_DESCRIPTION, parameters: schema.schema },
        },
      ];
      body.tool_choice = dialect.toolChoice(schema.name);
    }

    const parsed = await postJson({
      provider: dialect.id,
      url: `${baseUrl}/chat/completions`,
      headers: { authorization: `Bearer ${key}` },
      body,
      timeoutMs: options.timeoutMs ?? DEFAULT_HOSTED_TIMEOUT_MS,
      ...(callOptions.signal && { signal: callOptions.signal }),
      ...transportOptions(options),
    });
    if (!isObj(parsed)) throw fail('bad-response');

    // OpenRouter can answer 200 with an error object when the upstream fails.
    if (isObj(parsed.error)) {
      const status = parsed.error.code;
      throw typeof status === 'number' && Number.isInteger(status) && status >= 400
        ? fail('http-error', status)
        : fail('bad-response');
    }

    const choice = Array.isArray(parsed.choices) ? (parsed.choices[0] as unknown) : undefined;
    const message = isObj(choice) && isObj(choice.message) ? choice.message : undefined;
    if (!message) throw fail('bad-response');

    let content: string;
    if (schema) {
      // A refusal or plain text instead of the forced tool call is a bad response.
      const calls = Array.isArray(message.tool_calls) ? (message.tool_calls as unknown[]) : [];
      const fn = calls
        .map((c) => (isObj(c) && isObj(c.function) ? c.function : undefined))
        .find((f) => f?.name === schema.name);
      if (!fn) throw fail('bad-response');
      if (typeof fn.arguments === 'string') content = fn.arguments;
      else if (isObj(fn.arguments)) content = JSON.stringify(fn.arguments);
      else throw fail('bad-response');
    } else {
      if (typeof message.content !== 'string') throw fail('bad-response');
      content = message.content;
    }

    const usage = isObj(parsed.usage) ? parsed.usage : {};
    return {
      content,
      model: typeof parsed.model === 'string' && parsed.model ? parsed.model : request.model,
      usage: {
        promptTokens: tokenCount(usage.prompt_tokens),
        completionTokens: tokenCount(usage.completion_tokens),
      },
    };
  }

  return {
    id: dialect.id,
    region: ADAPTER_REGIONS[dialect.id],
    capabilities: { structuredOutput: 'tool-calling', seed: dialect.seedField !== undefined },
    complete,
  };
}

/** OpenAI Chat Completions (non-EU, PRV-04 opt-in only). */
export const createOpenAiProvider = (options: HostedOptions): LlmProvider =>
  createOpenAiCompatible(OPENAI, options);

/** OpenRouter (non-EU, PRV-04 opt-in only). */
export const createOpenRouterProvider = (options: HostedOptions): LlmProvider =>
  createOpenAiCompatible(OPENROUTER, options);

/** Mistral La Plateforme. Non-EU until its processor register row confirms EU processing. */
export const createMistralProvider = (options: HostedOptions): LlmProvider =>
  createOpenAiCompatible(MISTRAL, options);

/** xAI Grok (non-EU, PRV-04 opt-in only). Used for a parent's own key (ADR-0089). */
export const createXaiProvider = (options: HostedOptions): LlmProvider =>
  createOpenAiCompatible(XAI, options);
