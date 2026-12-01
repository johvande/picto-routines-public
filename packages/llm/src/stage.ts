import type { ValidationResult } from '@picto/schema';
import { cacheKey, type ParseCache } from './cache.js';
import type { LoadedPrompt } from './prompts.js';
import type { LlmRouter, RouteContext, RouteTarget } from './router.js';
import { completeStructured } from './structured.js';
import type { ChatMessage, ProviderId } from './types.js';

// One prompt stage through the router, validated with one retry (LLM-04) and cached per
// account (LLM-07). Shared by the two-stage step parser (S-12) and edit-patch (S-30). The
// prompt and the user message are never logged and never put in an error.

export interface StageProvenance {
  promptId: string;
  modelProvider: ProviderId;
  modelId: string;
  leftEu: boolean;
  /** 0 when the answer came from the cache, else 1 or 2 (schema retry). */
  attempts: 0 | 1 | 2;
}

export interface StageDeps {
  router: LlmRouter;
  /** The router's configured targets for a locale, in order (`routeTargets(config, locale)`). */
  targets: (locale: string) => RouteTarget[];
  cache: ParseCache;
  /** The configured seed (`ProvidersConfig.seed`), part of the cache key (LLM-07). */
  seed: number;
}

export interface Stage<T> {
  prompt: LoadedPrompt;
  system: string;
  user: string;
  schemaName: string;
  schema: Record<string, unknown>;
  validate: (data: unknown) => ValidationResult<T>;
  /** Output budget sent with the request; part of the cache key. */
  maxTokens: number;
  contextDigest: string;
}

export function fewShot(prompt: LoadedPrompt, locale: string): ChatMessage[] {
  return prompt.examplesFor(locale).flatMap((example): ChatMessage[] => [
    { role: 'user', content: JSON.stringify(example.input) },
    { role: 'assistant', content: JSON.stringify(example.output) },
  ]);
}

/**
 * Runs one stage. `epoch` is `cache.epoch()` read when the caller started, before any await,
 * so a purge at any later point drops this call's cache write.
 */
export async function runStage<T>(
  deps: StageDeps,
  ctx: RouteContext,
  stage: Stage<T>,
  epoch: number,
  signal: AbortSignal | undefined,
): Promise<{ value: T; provenance: StageProvenance }> {
  const { router, targets, cache, seed } = deps;
  const first = targets(ctx.locale)[0];
  const keyFor = (provider: ProviderId, model: string) =>
    cacheKey({
      accountId: ctx.userId,
      input: stage.user,
      locale: ctx.locale,
      promptRef: stage.prompt.ref,
      provider,
      model,
      seed,
      maxTokens: stage.maxTokens,
      contextDigest: stage.contextDigest,
      // Only the first target's answers are cached, so its setting is the one that applies.
      ...(first?.thinking !== undefined && { thinking: first.thinking }),
    });

  // Only the first configured target (self-hosted when it serves the locale) is cached, so
  // a fallback's answer is never served while the first target may be healthy (LLM-02).
  // While the parent's own provider is on (ADR-0089) nothing is read from the cache: an
  // earlier answer of the default model would hide the provider the parent chose.
  const personal = (await router.usesPersonalProvider?.(ctx.userId)) ?? false;
  const hit = !personal && first && cache.get(keyFor(first.provider, first.model));
  // An entry that left the EU is never served, so a revoked opt-in holds (PRV-04).
  if (hit && !hit.leftEu) {
    return {
      value: hit.value as T,
      provenance: {
        promptId: stage.prompt.ref,
        modelProvider: hit.provider,
        modelId: hit.modelId,
        leftEu: false,
        attempts: 0,
      },
    };
  }

  const examples = fewShot(stage.prompt, ctx.locale);
  const result = await completeStructured(
    router,
    ctx,
    {
      messages: [
        { role: 'system', content: stage.system },
        ...examples,
        { role: 'user', content: stage.user },
      ],
      responseSchema: { name: stage.schemaName, schema: stage.schema },
      maxTokens: stage.maxTokens,
      // Lets a caching adapter cache tools, system and examples, never the user message.
      fewShotMessages: examples.length,
      ...(signal && { signal }),
    },
    stage.validate,
  );
  const { provider, modelId } = result.response;
  // Stored only when no attempt left the EU (a non-EU answer served later would record a
  // non-EU processor after the parent withdrew the opt-in, PRV-04) and the first target
  // answered (the only key that is looked up, see above).
  if (!result.leftEu && provider === first?.provider && modelId === first.model) {
    cache.set(
      ctx.userId,
      keyFor(provider, modelId),
      { value: result.value, provider, modelId, leftEu: false },
      epoch,
    );
  }
  return {
    value: result.value,
    provenance: {
      promptId: stage.prompt.ref,
      modelProvider: provider,
      modelId,
      leftEu: result.leftEu,
      attempts: result.attempts,
    },
  };
}
