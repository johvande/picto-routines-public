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
  tokenCount,
  transportOptions,
  type HostedOptions,
} from './hosted-http.js';
import { TOOL_DESCRIPTION } from './openai-compatible.js';

// Gemini API generateContent (LLM-02; a product option for end users, C7). Structured
// output: one function declaration with the shared schema as `parametersJsonSchema`, forced
// with mode ANY (LLM-04). The key goes in a header, never in the URL. Non-EU: used only
// after the PRV-04 opt-in.

/** Gemini 3 and later (`gemini-3...`, `gemini-4...`); older IDs keep the earlier body. */
const CURRENT_MODEL = /^gemini-(?:[3-9]|\d{2,})(?:[.-]|$)/;
export const isCurrentGeminiModel = (model: string): boolean => CURRENT_MODEL.test(model);

/** Floor for maxOutputTokens on current models, which think before they answer. */
export const GEMINI_CURRENT_MIN_OUTPUT_TOKENS = 16_000;

export function createGeminiProvider(options: HostedOptions): LlmProvider {
  const baseUrl = hostedBaseUrl('gemini', options);
  const fail = (code: LlmProviderError['code']) => new LlmProviderError('gemini', code);

  async function complete(
    request: LlmRequest,
    callOptions: { signal?: AbortSignal } = {},
  ): Promise<LlmResponse> {
    const key = readApiKey('gemini', options.authEnv, options.env, options.apiKey);

    const body: Record<string, unknown> = {};
    const system = systemText(request.messages);
    if (system !== undefined) body.systemInstruction = { parts: [{ text: system }] };
    body.contents = request.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));
    // Gemini 3 and later: Google strongly recommends the default temperature (1.0), and these
    // models think before answering, so the token limit gets room (ADR-0089).
    const current = isCurrentGeminiModel(request.model);
    const generationConfig: Record<string, unknown> = current
      ? {}
      : { temperature: request.temperature ?? 0 };
    if (request.seed !== undefined) generationConfig.seed = request.seed;
    if (request.maxTokens !== undefined) {
      generationConfig.maxOutputTokens = current
        ? Math.max(request.maxTokens, GEMINI_CURRENT_MIN_OUTPUT_TOKENS)
        : request.maxTokens;
    }
    body.generationConfig = generationConfig;
    const schema = request.responseSchema;
    if (schema) {
      body.tools = [
        {
          functionDeclarations: [
            {
              name: schema.name,
              description: TOOL_DESCRIPTION,
              parametersJsonSchema: schema.schema,
            },
          ],
        },
      ];
      body.toolConfig = {
        functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [schema.name] },
      };
    }

    const parsed = await postJson({
      provider: 'gemini',
      url: `${baseUrl}/models/${encodeURIComponent(request.model)}:generateContent`,
      headers: { 'x-goog-api-key': key },
      body,
      timeoutMs: options.timeoutMs ?? DEFAULT_HOSTED_TIMEOUT_MS,
      ...(callOptions.signal && { signal: callOptions.signal }),
      ...transportOptions(options),
    });
    if (!isObj(parsed)) throw fail('bad-response');

    // A blocked prompt has no candidates; a blocked answer has no parts.
    const candidate = Array.isArray(parsed.candidates) ? (parsed.candidates[0] as unknown) : null;
    const parts =
      isObj(candidate) && isObj(candidate.content) && Array.isArray(candidate.content.parts)
        ? (candidate.content.parts as unknown[]).filter(isObj)
        : [];

    let content: string;
    if (schema) {
      const call = parts.map((p) => p.functionCall).find((f) => isObj(f) && f.name === schema.name);
      if (!isObj(call) || !isObj(call.args)) throw fail('bad-response');
      content = JSON.stringify(call.args);
    } else {
      const texts = parts.filter((p) => typeof p.text === 'string');
      if (texts.length === 0) throw fail('bad-response');
      content = texts.map((p) => p.text as string).join('');
    }

    const usage = isObj(parsed.usageMetadata) ? parsed.usageMetadata : {};
    return {
      content,
      model:
        typeof parsed.modelVersion === 'string' && parsed.modelVersion
          ? parsed.modelVersion
          : request.model,
      usage: {
        promptTokens: tokenCount(usage.promptTokenCount),
        completionTokens: tokenCount(usage.candidatesTokenCount),
      },
    };
  }

  return {
    id: 'gemini',
    region: ADAPTER_REGIONS.gemini,
    capabilities: { structuredOutput: 'tool-calling', seed: true },
    complete,
  };
}
