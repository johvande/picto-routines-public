// Test helpers for adapters (S-13 reuses the contract suite). Never import from product code.
// The no-network guard is a vitest setup file (vitest.config.ts), not an export here,
// because importing it patches globals.
export {
  ROUTINE_OUTPUT_FIXTURE,
  runLlmProviderContract,
  type ContractSubject,
  type SentRequest,
} from './contract.js';
export { createFakeProvider, type FakeLlmProvider, type FakeStep } from './fake-provider.js';
export {
  fixedResolver,
  recordedFetch,
  type FixtureReply,
  type RecordedCall,
  type RecordedFetch,
} from './recorded-fetch.js';
export { createFakeStepMatcher } from './fake-step-matcher.js';
export { loadMvpVocabulary, MVP_CONCEPTS_FILE } from './vocabulary.js';
export { readLlmCase, type LlmEvalCase } from './llm-cases.js';
