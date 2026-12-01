// Provider-agnostic LLM layer (LLM-02): one interface, adapters, EU-first router with
// per-user quota (PRV-04, MON-03). Test helpers live in `@picto/llm/testing`.
export {
  PROVIDER_IDS,
  type ChatMessage,
  type LlmProvider,
  type LlmRequest,
  type LlmResponse,
  type ProviderCapabilities,
  type ProviderId,
  type Region,
  type ResponseSchema,
  type TokenUsage,
} from './types.js';
export {
  LlmAbortedError,
  LlmConfigError,
  LlmNoEligibleProviderError,
  LlmOutputInvalidError,
  LlmProviderError,
  LlmQuotaExceededError,
  LlmRouterError,
  LlmUnavailableError,
  type LlmRouterErrorCode,
  type ProviderErrorCode,
} from './errors.js';
export {
  createSelfHostedProvider,
  DEFAULT_SELF_HOSTED_BASE_URL,
  DEFAULT_SELF_HOSTED_TIMEOUT_MS,
  type SelfHostedOptions,
} from './adapters/self-hosted.js';
export {
  ADAPTER_REGIONS,
  DEFAULT_HOSTED_TIMEOUT_MS,
  effectiveRegion,
  type HostedOptions,
} from './adapters/hosted-http.js';
export {
  createMistralProvider,
  createOpenAiProvider,
  createOpenRouterProvider,
  createXaiProvider,
} from './adapters/openai-compatible.js';
export { ANTHROPIC_API_VERSION, createAnthropicProvider } from './adapters/anthropic.js';
export { createGeminiProvider } from './adapters/gemini.js';
export {
  createProvidersFromConfig,
  type ProvidersFromConfigOptions,
} from './adapters/from-config.js';
export {
  parseProvidersConfig,
  type FallbackEntry,
  type ProviderEntry,
  type ProviderGateClearance,
  type ProvidersConfig,
  type SelfHostedEntry,
} from './config.js';
export {
  createInMemoryQuotaStore,
  type QuotaDecision,
  type QuotaKind,
  type QuotaLimit,
  type QuotaStore,
} from './quota.js';
export {
  LLM_CALL_LOG_KEYS,
  LLM_SKIP_LOG_KEYS,
  type LlmCallLogRecord,
  type LlmLogger,
  type LlmLogRecord,
  type LlmSkipLogRecord,
  type SkipReason,
} from './logging.js';
export {
  NON_EU_OPT_IN_READ_TIMEOUT_MS,
  createLlmRouter,
  type LlmRouter,
  type LlmRouterOptions,
  type NonEuOptInReader,
  type PersonalProvider,
  type PersonalProviderReader,
  type RoutedResponse,
  type RouteContext,
  type RouterRequest,
} from './router.js';
export { completeStructured, type StructuredResult } from './structured.js';
// ADR-0089: a parent's own key for Claude, Grok or Gemini.
export {
  PERSONAL_MODELS,
  PERSONAL_PROVIDER_IDS,
  checkPersonalProvider,
  createPersonalProvider,
  defaultPersonalModel,
  isPersonalModel,
  isPersonalProviderId,
  keyHint,
  looksLikeProviderKey,
  type ConnectionCheck,
  type PersonalProviderId,
  type PersonalProviderOptions,
} from './personal.js';
// S-12: two-stage parsing, prompts, cache, label check and routine assembly.
export { LlmInputError } from './errors.js';
export { routeTargets, type RouteTarget } from './router.js';
export {
  ACTIVE_PROMPTS,
  PROMPT_IDS,
  PromptError,
  loadPrompt,
  type LoadedPrompt,
  type PromptExample,
  type PromptId,
} from './prompts.js';
export {
  VocabularyError,
  conceptTermIndex,
  localisedConceptList,
  normaliseTerm,
  termsFor,
  vocabularyFromConceptList,
  type ConceptVocabulary,
  type LocaleTerms,
  type VocabularyConcept,
} from './vocabulary.js';
export {
  DEFAULT_CACHE_MAX_ENTRIES,
  cacheKey,
  createInMemoryParseCache,
  type CacheKeyParts,
  type CachedEntry,
  type ParseCache,
} from './cache.js';
export {
  MAX_INPUT_CHARS,
  createStepParser,
  type ParsedRoutine,
  type ParsedStep,
  type StageProvenance,
  type StepParser,
  type StepParserOptions,
} from './harness.js';
export {
  LABEL_TERMS,
  checkLabels,
  type LabelFlag,
  type LabelFlagCode,
  type LabelTerms,
} from './label-check.js';
export { createRoutineDrafts, type RoutineDraftInput, type RoutineDrafts } from './drafts.js';
// S-30: edit by instruction (LLM-08).
export {
  MAX_INSTRUCTION_CHARS,
  checkPatchTargets,
  createRoutinePatcher,
  type PatchBaseRoutine,
  type PatchOp,
  type RoutinePatcher,
  type RoutinePatcherOptions,
} from './edit-patch.js';
export {
  createRoutinePatches,
  type ResolvedStep,
  type RoutinePatchInput,
  type RoutinePatches,
} from './routine-patches.js';
export {
  RoutineAssemblyError,
  assembleRoutine,
  type AssembleOptions,
  type StepMatcher,
} from './assemble.js';
