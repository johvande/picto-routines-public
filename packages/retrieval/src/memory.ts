// Per-child symbol memory with an account default (S-10, PIC-06, ADR-0029), the first two
// steps of the PIC-04 order: child memory, account default, hybrid retrieval. A choice is
// keyed on concept ID (ADR-0026) and stores the set ID and symbol ID it was made in, never
// the set version, so it survives a new version of the set and a set swap. Per level: in the
// stored set the stored symbol answers while it is still in the active version: for a child
// choice when it maps to any concept there, for an account default only when it maps to the
// concept. In another set the concept is looked up again, and answers only when exactly one
// symbol of the active set maps to it (symbol-set-spec.md section 1). A choice that does not
// answer is skipped: the next step of the order answers, never an error to the parent.
// ADR-0084 (S23-9): a child choice may hold a symbol of another concept (the parent swapped
// the picture and the step kept its concept), so remember() checks only that the symbol is
// known in its version; account defaults keep the concept check. Which swaps are remembered
// at all is the API edit route's rule (S23b-0 option (c)).
import type { ConceptId } from '@picto/schema';
import type { SetSymbolRef, SymbolLibrary } from '@picto/symbols';
import type { RememberedSymbol, SymbolMemory } from './match.js';

export interface SymbolChoiceKey {
  accountId: string;
  childId: string;
  conceptId: ConceptId;
}

export type AccountDefaultKey = Omit<SymbolChoiceKey, 'childId'>;

/** The set a choice was made in and the symbol picked there. */
export interface StoredSymbolChoice {
  setId: string;
  symbolId: string;
}

/**
 * Storage of the choices. The API accounts module implements it on PostgreSQL (it owns the
 * child profiles); a store must answer and write only for a child of the given account.
 * One row per child and concept, and per account and concept: a save replaces it.
 */
export interface SymbolChoiceStore {
  /** Remembered choices for one concept; `child` only for the account's own child. */
  findChoices(key: SymbolChoiceKey): Promise<{
    child?: StoredSymbolChoice;
    account?: StoredSymbolChoice;
  }>;
  /** Inserts or replaces the child's choice. Throws when the child is not the account's. */
  saveChildChoice(choice: SymbolChoiceKey & StoredSymbolChoice): Promise<void>;
  /** Inserts or replaces the account default. */
  saveAccountDefault(choice: AccountDefaultKey & StoredSymbolChoice): Promise<void>;
  /** Both of the above in one transaction: both rows are written, or neither. */
  saveChildChoiceAndAccountDefault(choice: SymbolChoiceKey & StoredSymbolChoice): Promise<void>;
}

export type SymbolMemoryLevel = 'child' | 'account';

/**
 * Why a level did not answer. `symbol-not-in-version`: the stored set is active, but the
 * stored symbol is gone from its version or no longer maps to the concept. In another set:
 * `no-symbol-for-concept` or `several-symbols-for-concept`.
 */
export type SymbolMemorySkipReason =
  'symbol-not-in-version' | 'no-symbol-for-concept' | 'several-symbols-for-concept';

/** One line per lookup that found a choice. IDs of the set only: no concept, child or account. */
export interface SymbolMemoryLogEvent {
  event: 'symbol-memory';
  setId: string;
  setVersion: string;
  outcome: SymbolMemoryLevel | 'none';
  skipped: { level: SymbolMemoryLevel; reason: SymbolMemorySkipReason }[];
}

export interface SymbolMemoryService extends SymbolMemory {
  /**
   * Remembers the parent's pick for this child and concept, replacing an earlier pick (also
   * one made in another set). With `markAccountDefault` the pick also becomes the account
   * default (only when the parent marks it, PIC-06); both are written in one transaction.
   * The symbol may map to another concept (ADR-0084). Throws UnknownSymbolError when the
   * symbol maps to no concept in its set version (unknown symbol, version or set), and
   * SymbolNotForConceptError when `markAccountDefault` is set and the symbol does not map to
   * the concept. Enabled sets and licence clearance are the caller's check (SymbolUsePort in
   * the API), made before this call.
   */
  remember(choice: {
    accountId: string;
    childId: string;
    conceptId: ConceptId;
    symbol: SetSymbolRef;
    markAccountDefault?: boolean;
  }): Promise<void>;
  /** The checks of remember() without writing anything: throws the same errors. */
  check(choice: {
    conceptId: ConceptId;
    symbol: SetSymbolRef;
    markAccountDefault?: boolean;
  }): Promise<void>;
  /**
   * Marks a symbol as the account default for a concept, for every child. Throws
   * SymbolNotForConceptError when the symbol does not map to the concept in its version.
   */
  setAccountDefault(choice: {
    accountId: string;
    conceptId: ConceptId;
    symbol: SetSymbolRef;
  }): Promise<void>;
}

export class SymbolNotForConceptError extends Error {
  override name = 'SymbolNotForConceptError';
  constructor() {
    super('The symbol does not map to the concept in this set version');
  }
}

export class UnknownSymbolError extends Error {
  override name = 'UnknownSymbolError';
  constructor() {
    super('The symbol maps to no concept in this set version');
  }
}

export function createSymbolMemory(deps: {
  store: SymbolChoiceStore;
  symbols: Pick<SymbolLibrary, 'conceptsFor' | 'symbolsFor'>;
  log?: (event: SymbolMemoryLogEvent) => void;
}): SymbolMemoryService {
  const { store, symbols, log } = deps;

  const fits = async (ref: SetSymbolRef, conceptId: ConceptId) =>
    (await symbols.conceptsFor(ref)).includes(conceptId);

  const checked = async (ref: SetSymbolRef, conceptId: ConceptId) => {
    if (!(await fits(ref, conceptId))) throw new SymbolNotForConceptError();
    return { setId: ref.setId, symbolId: ref.symbolId };
  };

  /** A child choice (ADR-0084), and with `markAccountDefault` an account default too. */
  const checkedPick = async (
    ref: SetSymbolRef,
    conceptId: ConceptId,
    markAccountDefault: boolean | undefined,
  ) => {
    const concepts = await symbols.conceptsFor(ref);
    if (concepts.length === 0) throw new UnknownSymbolError();
    if (markAccountDefault && !concepts.includes(conceptId)) throw new SymbolNotForConceptError();
    return { setId: ref.setId, symbolId: ref.symbolId };
  };

  /**
   * The symbol of the active set for one stored choice, or why there is none. In the stored
   * set a child choice answers while its symbol maps to any concept of the active version
   * (ADR-0084); an account default must still map to the concept.
   */
  const resolve = async (
    level: SymbolMemoryLevel,
    stored: StoredSymbolChoice,
    conceptId: ConceptId,
    set: { setId: string; setVersion: string },
  ): Promise<{ symbolId: string } | { reason: SymbolMemorySkipReason }> => {
    if (stored.setId === set.setId) {
      const ref = { ...set, symbolId: stored.symbolId };
      const answers =
        level === 'child'
          ? (await symbols.conceptsFor(ref)).length > 0
          : await fits(ref, conceptId);
      return answers ? ref : { reason: 'symbol-not-in-version' };
    }
    const mapped = await symbols.symbolsFor(conceptId, set);
    const [only] = mapped;
    if (only === undefined) return { reason: 'no-symbol-for-concept' };
    if (mapped.length > 1) return { reason: 'several-symbols-for-concept' };
    return { symbolId: only };
  };

  return {
    async lookup({ childId, accountId, conceptId, set }) {
      const found = await store.findChoices({ accountId, childId, conceptId });
      const skipped: SymbolMemoryLogEvent['skipped'] = [];
      let hit: RememberedSymbol | undefined;
      for (const level of ['child', 'account'] as const) {
        const stored = found[level];
        if (stored === undefined) continue;
        const resolved = await resolve(level, stored, conceptId, set);
        if ('symbolId' in resolved) {
          hit = {
            symbol: {
              kind: 'set',
              setId: set.setId,
              setVersion: set.setVersion,
              symbolId: resolved.symbolId,
            },
            source: level,
          };
          break;
        }
        skipped.push({ level, reason: resolved.reason });
      }
      if (hit || skipped.length > 0) {
        log?.({
          event: 'symbol-memory',
          setId: set.setId,
          setVersion: set.setVersion,
          outcome: hit?.source ?? 'none',
          skipped,
        });
      }
      return hit;
    },

    async remember({ accountId, childId, conceptId, symbol, markAccountDefault }) {
      const picked = await checkedPick(symbol, conceptId, markAccountDefault);
      const choice = { accountId, childId, conceptId, ...picked };
      if (markAccountDefault) await store.saveChildChoiceAndAccountDefault(choice);
      else await store.saveChildChoice(choice);
    },

    async check({ conceptId, symbol, markAccountDefault }) {
      await checkedPick(symbol, conceptId, markAccountDefault);
    },

    async setAccountDefault({ accountId, conceptId, symbol }) {
      const choice = await checked(symbol, conceptId);
      await store.saveAccountDefault({ accountId, conceptId, ...choice });
    },
  };
}
