// Public interface of the API llm module (BE-03). S-21 adds only the provider list of the
// router config for the privacy settings screen; S-12 wires the router itself. S-13 review:
// loadProviders runs the provider gate on the loaded config at boot.
export {
  LLM_FIXTURES_DIR,
  PRIVACY_REGISTER_PATH,
  ProvidersGateError,
  loadProviders,
  type LoadProvidersPaths,
  type LoadedProviders,
} from './load-providers.js';
export { checkLoadedProviderGate, type GateClearance, type GateFinding } from './provider-gate.js';
export {
  ADAPTER_REGIONS_PATH,
  PROVIDERS_CONFIG_PATH,
  PROVIDER_IDS,
  adapterRegionsFrom,
  providerListFrom,
  readAdapterRegions,
  readProviderList,
  selectProviders,
  type AdapterRegions,
  type ProviderListEntry,
} from './provider-list.js';
