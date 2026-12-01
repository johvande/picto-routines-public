// Public interface of the retrieval package (PIC-04). S-08: keyword search with
// Unicode-safe normalisation (I18N-06). S-09: embedding adapter (PIC-05), vector index
// with model ID and index version, hybrid re-rank and match() with the 1-of-3 fallback.
// S-10: per-child symbol memory with an account default (PIC-06).
export {
  DEFAULT_LIMIT,
  UnknownLocaleError,
  buildKeywordIndex,
  type KeywordCandidate,
  type KeywordCorpusSource,
  type KeywordIndex,
  type KeywordQuery,
  type SetSymbol,
} from './keyword.js';
export type { EmbeddingProvider } from './embeddings/types.js';
export {
  EmbeddingConfigError,
  EmbeddingProviderError,
  type EmbeddingErrorCode,
} from './embeddings/errors.js';
export {
  DEFAULT_EMBEDDINGS_BATCH_SIZE,
  DEFAULT_EMBEDDINGS_TIMEOUT_MS,
  createSelfHostedEmbedder,
  embedderFromEnv,
  type EmbeddingsTransport,
  type HostResolver,
  type ResolvedAddress,
  type SelfHostedEmbedderOptions,
  type TransportRequest,
  type TransportResponse,
} from './embeddings/self-hosted.js';
export {
  RETRIEVAL_CONFIG_PATH,
  RetrievalConfigError,
  loadRetrievalConfig,
  parseRetrievalConfig,
  type RetrievalConfig,
} from './config.js';
export {
  INDEX_RECIPE,
  VectorIndexStaleError,
  buildVectorIndex,
  openVectorIndex,
  type StaleReason,
  type VectorBuildReport,
  type VectorCandidate,
  type VectorCorpusSource,
  type VectorIndex,
} from './vector.js';
export {
  EmptyLabelError,
  NotEnoughCandidatesError,
  createRetriever,
  type MatchContext,
  type MatchResult,
  type MatchSignal,
  type MatchStep,
  type RankedCandidate,
  type RememberedSymbol,
  type Retriever,
  type SymbolMemory,
} from './match.js';
export {
  SymbolNotForConceptError,
  UnknownSymbolError,
  createSymbolMemory,
  type AccountDefaultKey,
  type StoredSymbolChoice,
  type SymbolChoiceKey,
  type SymbolChoiceStore,
  type SymbolMemoryLevel,
  type SymbolMemoryLogEvent,
  type SymbolMemorySkipReason,
  type SymbolMemoryService,
} from './memory.js';
