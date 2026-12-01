// Public interface of the API entitlements module (BE-03): quota counts in PostgreSQL
// (MON-03, S11-1, SEC-4). Plans and paid entitlements come later (MON-01).
export {
  createPgQuotaStore,
  type PgQuotaStoreOptions,
  type QuotaPool,
  type QuotaSqlClient,
} from './pg-quota-store.js';
