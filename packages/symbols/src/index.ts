// Public interface of the symbols module (BE-03, PIC-02, PIC-03). Set-specific code
// lives in adapters/<setId>/ and is reached through '@picto/symbols/adapters'.
export type {
  AttributionLine,
  BundleSymbol,
  ConceptMapping,
  ImportReport,
  ImportSource,
  SetSymbolRef,
  SymbolBundle,
  SymbolLibrary,
  SymbolLicence,
  SymbolSetAdapter,
  SymbolSetInfo,
} from './types.js';
export {
  ConceptListError,
  MVP_CONCEPTS_PATH,
  loadConceptList,
  readConceptList,
  readMvpConcepts,
  type ConceptLabel,
  type ConceptListEntry,
  type ReviewStatus,
} from './concepts.js';
export { AssetConflictError, MemoryAssetStore, sha256Hex, type AssetStore } from './assets.js';
export { S3AssetStore, s3ConfigFromEnv, type S3AssetConfig } from './s3-assets.js';
export {
  MemorySymbolRepository,
  SetExistsError,
  type NewSet,
  type StoredSet,
  type SymbolRepository,
  type WriteCounts,
} from './repository.js';
export { PgSymbolRepository, type SqlClient, type SqlPool } from './pg-repository.js';
export {
  EmbeddingStoreError,
  MemorySymbolEmbeddingStore,
  type EmbeddingBuild,
  type EmbeddingBuildInput,
  type NearestQuery,
  type NearestSymbol,
  type SymbolEmbeddingStore,
  type SymbolVector,
} from './embedding-store.js';
export { PgSymbolEmbeddingStore } from './pg-embedding-store.js';
export {
  ImportConflictError,
  ImportValidationError,
  importBundle,
  reportFileName,
  sourceChecksum,
  type ImportDeps,
} from './import.js';
export { SymbolNotFoundError, createSymbolLibrary } from './library.js';
export {
  checkLicences,
  formatLicenceProblem,
  type LicenceCheckResult,
  type LicenceProblem,
} from './licence-gate.js';
export {
  SYMBOL_SETS_CONFIG_PATH,
  SymbolSetConfigError,
  loadSymbolSetConfig,
  parseSymbolSetConfig,
  profileFor,
  type EnabledSet,
  type SymbolSetConfig,
  type SymbolSetProfile,
} from './symbol-sets-config.js';
export { MIGRATIONS_DIR, readMigrations, type SqlMigration } from './migrations.js';
