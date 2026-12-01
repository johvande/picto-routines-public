// Symbol memory storage (S-10, PIC-06): the symbol a parent picked per child and concept,
// and the account defaults a parent marked. Keyed on concept ID only (ADR-0026, ADR-0029):
// one row per child and concept and per account and concept, holding the set ID and symbol
// ID of the pick (no set version, no free text); a pick in another set replaces the row.
// The resolution order, the set swap through the concept layer and the check that a
// remembered symbol still exists in the active set version live in packages/retrieval
// (createSymbolMemory); this store fits its SymbolChoiceStore port. The compiled API cannot
// import the package source (S05-11), so the port is repeated here by shape, and
// symbol-choices.test.ts fails when the two declarations drift apart.
// Rows are reached only for the parent's own children: another parent's child is "not found".
// Two stores, like the child profiles: PostgreSQL and the in-memory store of tests.
import type { AccountsStore } from './account-data.js';
import type { MemoryAccountsDatabase } from './better-auth.js';
import { CHILD_TABLES, ChildNotFoundError } from './children.js';
import type { SqlClient } from './repository.js';

export const ACCOUNT_SYMBOL_DEFAULTS_TABLE = 'account_symbol_defaults';

export interface SymbolChoiceKey {
  accountId: string;
  childId: string;
  conceptId: string;
}

export type AccountDefaultKey = Omit<SymbolChoiceKey, 'childId'>;

/** Same shape as StoredSymbolChoice in packages/retrieval. */
export interface StoredSymbolChoice {
  setId: string;
  symbolId: string;
}

/** Same shape as SymbolChoiceStore in packages/retrieval. */
export interface SymbolChoiceStore {
  /** Remembered choices for one concept; `child` only for the account's own child. */
  findChoices(key: SymbolChoiceKey): Promise<{
    child?: StoredSymbolChoice;
    account?: StoredSymbolChoice;
  }>;
  /** Inserts or replaces the child's choice. ChildNotFoundError for another parent's child. */
  saveChildChoice(choice: SymbolChoiceKey & StoredSymbolChoice): Promise<void>;
  /** Inserts or replaces the account default. */
  saveAccountDefault(choice: AccountDefaultKey & StoredSymbolChoice): Promise<void>;
  /** Both of the above in one transaction: both rows are written, or neither. */
  saveChildChoiceAndAccountDefault(choice: SymbolChoiceKey & StoredSymbolChoice): Promise<void>;
}

/** One choice in export-my-data. */
export interface SymbolChoiceExport {
  conceptId: string;
  setId: string;
  symbolId: string;
  chosenAt: string;
}

export class InvalidSymbolChoiceError extends Error {
  override name = 'InvalidSymbolChoiceError';
  readonly statusCode = 400;
  readonly code = 'invalid-symbol-choice';
  constructor() {
    super('invalid-symbol-choice');
  }
}

// Identifiers, not user text: the ASCII classes match routine.schema.json and the checks
// in 0006_symbol_choices.sql.
const CONCEPT_ID = /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$/;
const SET_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const validKey = (k: AccountDefaultKey) =>
  k.conceptId.length <= 200 && CONCEPT_ID.test(k.conceptId);

const validSymbolId = (id: string) => {
  const length = [...id].length;
  return length >= 1 && length <= 200 && !CONTROL.test(id);
};

function checkChoice(choice: AccountDefaultKey & StoredSymbolChoice) {
  const validSet = choice.setId.length <= 100 && SET_ID.test(choice.setId);
  if (!validKey(choice) || !validSet || !validSymbolId(choice.symbolId)) {
    throw new InvalidSymbolChoiceError();
  }
}

type Row = Record<string, unknown>;
const C = CHILD_TABLES.symbolChoice;
const D = ACCOUNT_SYMBOL_DEFAULTS_TABLE;
const P = CHILD_TABLES.profile;
/** The composite foreign key of a child choice to its child (0006_symbol_choices.sql). */
const CHILD_FK = 'child_symbol_choices_child_fk';

const toDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0);

const toExport = (row: Row): SymbolChoiceExport => ({
  conceptId: String(row['concept_id']),
  setId: String(row['set_id']),
  symbolId: String(row['symbol_id']),
  chosenAt: toDate(row['chosen_at']).toISOString(),
});

const byKey = (a: Row, b: Row) => {
  const ka = String(a['concept_id']);
  const kb = String(b['concept_id']);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
};

// In memory --------------------------------------------------------------------------

const table = (db: MemoryAccountsDatabase, name: string): Row[] => (db[name] ??= []);

function memoryStore(db: MemoryAccountsDatabase): SymbolChoiceStore {
  const owns = (accountId: string, childId: string) =>
    table(db, P).some((p) => p['id'] === childId && p['account_id'] === accountId);
  const upsert = (rows: Row[], same: (r: Row) => boolean, row: Row) => {
    const i = rows.findIndex(same);
    if (i >= 0) rows.splice(i, 1, row);
    else rows.push(row);
  };
  const stored = (row: Row): StoredSymbolChoice => ({
    setId: String(row['set_id']),
    symbolId: String(row['symbol_id']),
  });
  const putChild = (choice: SymbolChoiceKey & StoredSymbolChoice) =>
    upsert(
      table(db, C),
      (r) => r['child_id'] === choice.childId && r['concept_id'] === choice.conceptId,
      {
        child_id: choice.childId,
        account_id: choice.accountId,
        workspace_id: null,
        concept_id: choice.conceptId,
        set_id: choice.setId,
        symbol_id: choice.symbolId,
        chosen_at: new Date(),
      },
    );
  const putDefault = (choice: AccountDefaultKey & StoredSymbolChoice) =>
    upsert(
      table(db, D),
      (r) => r['account_id'] === choice.accountId && r['concept_id'] === choice.conceptId,
      {
        account_id: choice.accountId,
        workspace_id: null,
        concept_id: choice.conceptId,
        set_id: choice.setId,
        symbol_id: choice.symbolId,
        chosen_at: new Date(),
      },
    );
  // Checks first, then every write in one synchronous step: nothing is written on a refusal.
  const write = (work: () => void, child?: SymbolChoiceKey) => {
    if (child && !owns(child.accountId, child.childId)) {
      return Promise.reject(new ChildNotFoundError());
    }
    work();
    return Promise.resolve();
  };
  const checked = (choice: AccountDefaultKey & StoredSymbolChoice) => {
    try {
      checkChoice(choice);
      return undefined;
    } catch (error) {
      return Promise.reject(error as Error);
    }
  };

  return {
    findChoices(key) {
      if (!validKey(key)) return Promise.resolve({});
      const sameKey = (r: Row) =>
        r['account_id'] === key.accountId && r['concept_id'] === key.conceptId;
      const child = owns(key.accountId, key.childId)
        ? table(db, C).find((r) => sameKey(r) && r['child_id'] === key.childId)
        : undefined;
      const account = table(db, D).find(sameKey);
      return Promise.resolve({
        ...(child ? { child: stored(child) } : {}),
        ...(account ? { account: stored(account) } : {}),
      });
    },
    saveChildChoice(choice) {
      return checked(choice) ?? write(() => putChild(choice), choice);
    },
    saveAccountDefault(choice) {
      return checked(choice) ?? write(() => putDefault(choice));
    },
    saveChildChoiceAndAccountDefault(choice) {
      return (
        checked(choice) ??
        write(() => {
          putChild(choice);
          putDefault(choice);
        }, choice)
      );
    },
  };
}

// PostgreSQL -------------------------------------------------------------------------

/** A child deleted between the ownership check and the write: "not found", like any other. */
const childGone = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: unknown }).code === '23503' &&
  (error as { constraint?: unknown }).constraint === CHILD_FK;

async function upsertChild(client: SqlClient, choice: SymbolChoiceKey & StoredSymbolChoice) {
  try {
    // Inserts only for the parent's own child: the SELECT finds nothing otherwise. The WHERE
    // of DO UPDATE never replaces a row of another account (the keys already prevent one;
    // this keeps it so if they change).
    const { rowCount } = await client.query(
      `INSERT INTO ${C} (child_id, account_id, concept_id, set_id, symbol_id)
       SELECT id, account_id, $3, $4, $5 FROM ${P} WHERE id = $1 AND account_id = $2
       ON CONFLICT (child_id, concept_id)
       DO UPDATE SET set_id = EXCLUDED.set_id, symbol_id = EXCLUDED.symbol_id, chosen_at = now()
       WHERE ${C}.account_id = EXCLUDED.account_id`,
      [choice.childId, choice.accountId, choice.conceptId, choice.setId, choice.symbolId],
    );
    if ((rowCount ?? 0) === 0) throw new ChildNotFoundError();
  } catch (error) {
    if (childGone(error)) throw new ChildNotFoundError();
    throw error;
  }
}

async function upsertDefault(client: SqlClient, choice: AccountDefaultKey & StoredSymbolChoice) {
  // An unknown account fails on the auth_user foreign key (fail closed). Callers pass the
  // logged-in parent's account, so that only happens for an account deleted meanwhile.
  await client.query(
    `INSERT INTO ${D} (account_id, concept_id, set_id, symbol_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (account_id, concept_id)
     DO UPDATE SET set_id = EXCLUDED.set_id, symbol_id = EXCLUDED.symbol_id, chosen_at = now()
     WHERE ${D}.account_id = EXCLUDED.account_id`,
    [choice.accountId, choice.conceptId, choice.setId, choice.symbolId],
  );
}

function postgresStore(
  connect: () => Promise<SqlClient & { release(destroy?: boolean): void }>,
): SymbolChoiceStore {
  // `discard` marks a connection in an unknown state (a failed ROLLBACK): it is destroyed,
  // not returned to the pool with a transaction that may still be open.
  const run = async <T>(
    work: (client: SqlClient, discard: () => void) => Promise<T>,
  ): Promise<T> => {
    const client = await connect();
    let destroy = false;
    try {
      return await work(client, () => {
        destroy = true;
      });
    } finally {
      client.release(destroy);
    }
  };

  return {
    findChoices: (key) =>
      validKey(key)
        ? run(async (client) => {
            // The child choice only when the child is the account's own (account_id is part
            // of the child's composite key, so the join cannot cross parents).
            const childId = UUID.test(key.childId) ? key.childId : null;
            const { rows } = await client.query(
              `SELECT 'child' AS level, set_id, symbol_id FROM ${C}
                WHERE child_id = $2::uuid AND account_id = $1 AND concept_id = $3
               UNION ALL
               SELECT 'account', set_id, symbol_id FROM ${D}
                WHERE account_id = $1 AND concept_id = $3`,
              [key.accountId, childId, key.conceptId],
            );
            const found: { child?: StoredSymbolChoice; account?: StoredSymbolChoice } = {};
            for (const row of rows) {
              const level = row['level'];
              if (level !== 'child' && level !== 'account') continue;
              found[level] = { setId: String(row['set_id']), symbolId: String(row['symbol_id']) };
            }
            return found;
          })
        : Promise.resolve({}),
    saveChildChoice: async (choice) => {
      checkChoice(choice);
      if (!UUID.test(choice.childId)) throw new ChildNotFoundError();
      await run((client) => upsertChild(client, choice));
    },
    saveAccountDefault: async (choice) => {
      checkChoice(choice);
      await run((client) => upsertDefault(client, choice));
    },
    saveChildChoiceAndAccountDefault: async (choice) => {
      checkChoice(choice);
      if (!UUID.test(choice.childId)) throw new ChildNotFoundError();
      // One transaction, child row first: a concurrent save of the same child and concept
      // waits on the child row until this one commits, so both rows end on the same pick.
      await run(async (client, discard) => {
        await client.query('BEGIN');
        try {
          await upsertChild(client, choice);
          await upsertDefault(client, choice);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK').catch(discard);
          throw error;
        }
      });
    },
  };
}

/** The symbol choice store on the accounts module's database. */
export function symbolChoiceStore(database: AccountsStore): SymbolChoiceStore {
  if (database.kind === 'memory') return memoryStore(database.db);
  const pool = database.pool;
  return postgresStore(() => pool.connect());
}

// Account deletion and export (PRV-05, S-33) -----------------------------------------

export interface DeletedSymbolChoices {
  childSymbolChoices: number;
  accountSymbolDefaults: number;
}

/** Deletes every symbol choice and default of the account on the caller's transaction. */
export async function deleteAccountSymbolChoices(
  client: SqlClient,
  accountId: string,
): Promise<DeletedSymbolChoices> {
  const choices = await client.query(`DELETE FROM ${C} WHERE account_id = $1`, [accountId]);
  const defaults = await client.query(`DELETE FROM ${D} WHERE account_id = $1`, [accountId]);
  return {
    childSymbolChoices: choices.rowCount ?? 0,
    accountSymbolDefaults: defaults.rowCount ?? 0,
  };
}

/** Choices of the account for export-my-data: per child ID (internal), and the defaults. */
export interface SymbolChoicesOfAccount {
  byChild: Map<string, SymbolChoiceExport[]>;
  defaults: SymbolChoiceExport[];
}

function group(choices: Row[], defaults: Row[]): SymbolChoicesOfAccount {
  const byChild = new Map<string, SymbolChoiceExport[]>();
  for (const row of [...choices].sort(byKey)) {
    const childId = String(row['child_id']);
    byChild.set(childId, [...(byChild.get(childId) ?? []), toExport(row)]);
  }
  return { byChild, defaults: [...defaults].sort(byKey).map(toExport) };
}

export function exportAccountSymbolChoicesMemory(
  db: MemoryAccountsDatabase,
  accountId: string,
): SymbolChoicesOfAccount {
  return group(
    table(db, C).filter((r) => r['account_id'] === accountId),
    table(db, D).filter((r) => r['account_id'] === accountId),
  );
}

export async function exportAccountSymbolChoicesPostgres(
  client: SqlClient,
  accountId: string,
): Promise<SymbolChoicesOfAccount> {
  const choices = await client.query(
    `SELECT child_id, concept_id, set_id, symbol_id, chosen_at FROM ${C} WHERE account_id = $1`,
    [accountId],
  );
  const defaults = await client.query(
    `SELECT concept_id, set_id, symbol_id, chosen_at FROM ${D} WHERE account_id = $1`,
    [accountId],
  );
  return group(choices.rows, defaults.rows);
}
