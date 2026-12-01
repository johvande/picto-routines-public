// Test helpers of the retrieval package, for tests and the eval runner. Not for production.
export { DEFAULT_FAKE_DIMENSIONS, createFakeEmbedder, type FakeEmbedder } from './fake-embedder.js';
export { profileCorpus, type TestCorpus } from './corpus.js';
export { ChildNotOwnedError, MemorySymbolChoiceStore } from './symbol-choices.js';
