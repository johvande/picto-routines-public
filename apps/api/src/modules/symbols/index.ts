// Public interface of the API symbols module (BE-03). Other modules import from here only.
export { registerCreditsRoutes, type CreditEntry, type CreditsSource } from './credits.js';
export {
  SYMBOL_SETS_CONFIG_PATH,
  enabledSetsFor,
  readEnabledSets,
  readSymbolSetProfile,
  symbolSetProfileFor,
  type EnabledSet,
  type SymbolSetProfile,
} from './enabled-sets.js';
export { createPgCreditsSource, type CreditsQuery } from './pg-credits.js';
export {
  PICKER_LIMIT,
  registerSymbolPickerRoutes,
  searchKey,
  type PickerEntry,
  type PickerSymbolRef,
  type SymbolPickerSource,
} from './picker.js';
export { createPgSymbolPickerSource, keywordsFor } from './pg-picker.js';
export { createPgSymbolUseCheck, type SymbolUseCheck } from './pg-symbol-use.js';
export {
  S3_SYMBOL_REQUEST_TIMEOUT_MS,
  SymbolAssetMissingError,
  createS3SymbolAssets,
  type SymbolAssets,
} from './s3-symbol-assets.js';
