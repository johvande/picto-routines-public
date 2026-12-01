// The only place that lists symbol sets (symbol-set-spec section 6). Code outside
// packages/symbols/adapters/ gets an adapter by set ID from here and never names a set.
import type { ImportDeps } from '../src/import.js';
import type { SymbolSetAdapter } from '../src/types.js';
import { FIXTURE_SET_ID, createFixtureAdapter } from './fixture/index.js';
import { SCLERA_SET_ID, createScleraAdapter } from './sclera/index.js';

export const ADAPTERS: Readonly<Record<string, (deps: ImportDeps) => SymbolSetAdapter>> = {
  [FIXTURE_SET_ID]: createFixtureAdapter,
  [SCLERA_SET_ID]: createScleraAdapter,
};

/**
 * Names of sets with an adapter here or planned (PIC-01, PIC-10). The set-neutrality test
 * fails when code outside adapters/ mentions one of them.
 */
export const KNOWN_SET_NAMES: readonly string[] = [
  FIXTURE_SET_ID,
  SCLERA_SET_ID,
  'mulberry',
  'arasaac',
  'pictogenda',
];

/**
 * Known set names distinctive enough to flag anywhere outside adapters/, also once they have
 * an adapter. The fixture set's ID is a common word, so it is only flagged as a set ID value.
 */
export const BRAND_SET_NAMES: readonly string[] = KNOWN_SET_NAMES.filter(
  (name) => name !== FIXTURE_SET_ID,
);

export function adapterFor(setId: string, deps: ImportDeps): SymbolSetAdapter {
  const create = ADAPTERS[setId];
  if (!create) {
    throw new Error(`No adapter for set ${setId}; available: ${Object.keys(ADAPTERS).join(', ')}`);
  }
  return create(deps);
}
