// Privacy opt-ins of a parent account (S-21): (a) data may go to LLM providers outside the
// EU (PRV-04), (b) data may help improve the app (PRV-06). Two separate opt-ins, both off
// by default and revocable. Every change is an append-only consent record with the account,
// the opt-in, granted or revoked, the time, the wording version and the language of the
// wording shown. The current state is the latest record; a grant counts only for the
// current wording version, so new wording switches the opt-in off until the parent agrees
// again (fail closed). Two stores, like the login data: PostgreSQL and the in-memory store.
// Nothing here logs.
import type { AccountsStore } from './account-data.js';
import type { MemoryAccountsDatabase } from './better-auth.js';
import { isConsentLocale, type ConsentLocale } from './children.js';
import type { SqlClient } from './repository.js';

/** Same list as packages/i18n OPT_IN_IDS (a test keeps them equal). */
export const OPT_INS = ['non-eu-providers', 'model-improvement'] as const;
export type OptIn = (typeof OPT_INS)[number];

/**
 * Version of the wording the web app shows per opt-in (packages/i18n `settings.optIn.*`).
 * Placeholder wording until the legal review (open question S21-1).
 */
export const OPT_IN_WORDING_VERSIONS = {
  'non-eu-providers': 'non-eu-providers-draft-1',
  'model-improvement': 'model-improvement-draft-1',
} as const satisfies Record<OptIn, string>;

export const OPT_IN_TABLE = 'account_opt_ins';

export const isOptIn = (value: unknown): value is OptIn =>
  typeof value === 'string' && (OPT_INS as readonly string[]).includes(value);

export interface OptInState {
  /** On: the latest record grants the current wording version. */
  granted: boolean;
  /** The latest record grants older wording: off until the parent agrees to the new text. */
  outdatedGrant: boolean;
  /** Wording version of the latest record, null without any record. */
  wordingVersion: string | null;
  /** Time of the latest record, null without any record. */
  changedAt: Date | null;
  /**
   * Id of the latest record, 0 without any record. A change must send the revision it was
   * based on (optimistic concurrency), so a stale tab cannot overwrite a newer choice.
   */
  revision: number;
}

export type OptInStates = Record<OptIn, OptInState>;

export interface OptInChange {
  optIn: OptIn;
  granted: boolean;
  /** The wording version the parent saw. */
  wordingVersion: string;
  /** Language of the wording the parent saw. */
  locale: ConsentLocale;
  /** The revision of this opt-in the change is based on (OptInState.revision). */
  revision: number;
}

/**
 * `recorded`: the revision matched; the record was appended (or nothing changed).
 * `conflict`: the latest record is not the one the change was based on; nothing written.
 * Either way `states` is the state after the call.
 */
export interface OptInRecordResult {
  status: 'recorded' | 'conflict';
  states: OptInStates;
}

export interface OptInStore {
  current(accountId: string): Promise<OptInStates>;
  /**
   * Appends a record when `change.revision` is the revision of the latest record of that
   * opt-in (0 when there is none); otherwise answers `conflict` and writes nothing. No record
   * is added when the latest one already says the same (granted, version and language), or
   * for a revoke without any earlier record. A revoke is stored under the current wording
   * version, whatever version the change names.
   */
  record(accountId: string, change: OptInChange): Promise<OptInRecordResult>;
}

/** One record in export-my-data: no internal IDs. */
export interface OptInRecordExport {
  optIn: OptIn;
  granted: boolean;
  wordingVersion: string;
  locale: ConsentLocale;
  recordedAt: string;
}

/** Live source of opt-in (a) for the LLM router (packages/llm NonEuOptInReader). */
export interface NonEuOptInReader {
  nonEuAllowed(accountId: string): Promise<boolean>;
}

/**
 * Live source of opt-in (b) for later stories (evals, PRV-06). Nothing uses data for model
 * improvement yet; this only exposes the parent's choice.
 */
export interface ModelImprovementOptInReader {
  modelImprovementAllowed(accountId: string): Promise<boolean>;
}

/** Reads the store on every call: no caching, so a revoke holds from the next call on. */
export const nonEuOptInReader = (store: OptInStore): NonEuOptInReader => ({
  nonEuAllowed: async (accountId) => (await store.current(accountId))['non-eu-providers'].granted,
});

export const modelImprovementOptInReader = (store: OptInStore): ModelImprovementOptInReader => ({
  modelImprovementAllowed: async (accountId) =>
    (await store.current(accountId))['model-improvement'].granted,
});

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

// Printable ASCII without spaces, 1 to 64 characters, like the database check: a version is
// an identifier the web app sends back, never free text.
const VERSION = /^[\x21-\x7e]{1,64}$/;

const CHANGE_FIELDS = ['granted', 'locale', 'revision', 'wordingVersion'];

const isRevision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * Validates `{ granted, wordingVersion, locale, revision }` for the opt-in in the URL;
 * undefined otherwise.
 */
export function parseOptInChange(optIn: unknown, body: unknown): OptInChange | undefined {
  if (!isOptIn(optIn) || !isObject(body)) return undefined;
  const keys = Object.keys(body).sort();
  if (keys.length !== CHANGE_FIELDS.length || keys.some((k, i) => k !== CHANGE_FIELDS[i])) {
    return undefined;
  }
  const { granted, wordingVersion, locale, revision } = body;
  if (typeof granted !== 'boolean' || !isConsentLocale(locale)) return undefined;
  if (typeof wordingVersion !== 'string' || !VERSION.test(wordingVersion)) return undefined;
  if (!isRevision(revision)) return undefined;
  return { optIn, granted, wordingVersion, locale, revision };
}

type Row = Record<string, unknown>;
const T = OPT_IN_TABLE;

const toDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0);

/** The states from the latest record per opt-in. */
function statesFrom(latest: Partial<Record<OptIn, Row>>): OptInStates {
  const state = (optIn: OptIn): OptInState => {
    const row = latest[optIn];
    if (!row) {
      return {
        granted: false,
        outdatedGrant: false,
        wordingVersion: null,
        changedAt: null,
        revision: 0,
      };
    }
    const wordingVersion = String(row['wording_version']);
    const current = wordingVersion === OPT_IN_WORDING_VERSIONS[optIn];
    return {
      granted: row['granted'] === true && current,
      outdatedGrant: row['granted'] === true && !current,
      wordingVersion,
      changedAt: toDate(row['recorded_at']),
      // bigint arrives as a string from pg; ids stay far below 2^53.
      revision: Number(row['id']),
    };
  };
  return {
    'non-eu-providers': state('non-eu-providers'),
    'model-improvement': state('model-improvement'),
  };
}

function toExport(row: Row): OptInRecordExport {
  const optIn = row['opt_in'];
  const locale = row['locale'];
  if (!isOptIn(optIn) || !isConsentLocale(locale)) throw new Error(`${T}: unknown value`);
  return {
    optIn,
    granted: row['granted'] === true,
    wordingVersion: String(row['wording_version']),
    locale,
    recordedAt: toDate(row['recorded_at']).toISOString(),
  };
}

/**
 * What a change does on top of the latest record of its opt-in: `conflict` when it was based
 * on another revision, `unchanged` when the latest record already says the same (or a
 * revoke meets no record), otherwise the record to append. A revoke always names the
 * current wording version: the version a client sends with a revoke is never stored.
 */
function plan(
  last: Row | undefined,
  change: OptInChange,
): 'conflict' | 'unchanged' | Pick<OptInChange, 'granted' | 'wordingVersion' | 'locale'> {
  const revision = last ? Number(last['id']) : 0;
  if (change.revision !== revision) return 'conflict';
  const wordingVersion = change.granted
    ? change.wordingVersion
    : OPT_IN_WORDING_VERSIONS[change.optIn];
  if (!last)
    return change.granted ? { granted: true, wordingVersion, locale: change.locale } : 'unchanged';
  const same =
    last['granted'] === change.granted &&
    last['wording_version'] === wordingVersion &&
    last['locale'] === change.locale;
  return same ? 'unchanged' : { granted: change.granted, wordingVersion, locale: change.locale };
}

// In memory --------------------------------------------------------------------------

const table = (db: MemoryAccountsDatabase): Row[] => (db[T] ??= []);

function memoryStore(db: MemoryAccountsDatabase): OptInStore {
  const latest = (accountId: string) => {
    const found: Partial<Record<OptIn, Row>> = {};
    for (const row of table(db)) {
      const optIn = row['opt_in'];
      if (row['account_id'] === accountId && isOptIn(optIn)) found[optIn] = row;
    }
    return found;
  };
  // Like the identity column: never reused, also after an account's rows are deleted.
  const nextId = () => Math.max(0, ...table(db).map((r) => Number(r['id']))) + 1;
  return {
    current: (accountId) => Promise.resolve(statesFrom(latest(accountId))),
    // Synchronous from read to write, so two calls cannot interleave (as the lock in PostgreSQL).
    record(accountId, change) {
      const next = plan(latest(accountId)[change.optIn], change);
      if (typeof next === 'object') {
        table(db).push({
          id: nextId(),
          account_id: accountId,
          workspace_id: null,
          opt_in: change.optIn,
          granted: next.granted,
          wording_version: next.wordingVersion,
          locale: next.locale,
          recorded_at: new Date(),
        });
      }
      return Promise.resolve({
        status: next === 'conflict' ? 'conflict' : 'recorded',
        states: statesFrom(latest(accountId)),
      });
    },
  };
}

// PostgreSQL -------------------------------------------------------------------------

// The latest record per opt-in, by `id` (an identity column): insertion order, which also
// holds for records that share a timestamp.
const SELECT_LATEST = `
  SELECT DISTINCT ON (opt_in) id, opt_in, granted, wording_version, recorded_at
    FROM ${T} WHERE account_id = $1 ORDER BY opt_in, id DESC`;

async function currentPostgres(client: SqlClient, accountId: string): Promise<OptInStates> {
  const { rows } = await client.query(SELECT_LATEST, [accountId]);
  const latest: Partial<Record<OptIn, Row>> = {};
  for (const row of rows) {
    const optIn = row['opt_in'];
    if (isOptIn(optIn)) latest[optIn] = row;
  }
  return statesFrom(latest);
}

function postgresStore(
  connect: () => Promise<SqlClient & { release(destroy?: boolean): void }>,
): OptInStore {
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
    current: (accountId) => run((client) => currentPostgres(client, accountId)),
    record: (accountId, change) =>
      run(async (client, discard) => {
        await client.query('BEGIN');
        try {
          // One writer per (account, opt-in) at a time: the read of the latest record and the
          // insert cannot interleave with another change, so a stale revision is always seen.
          // Two-key form, apart from the one-key lock of the migration runner. A hash collision
          // only makes two unrelated changes wait for each other.
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', [
            accountId,
            change.optIn,
          ]);
          const { rows } = await client.query(
            `SELECT id, granted, wording_version, locale FROM ${T}
             WHERE account_id = $1 AND opt_in = $2 ORDER BY id DESC LIMIT 1`,
            [accountId, change.optIn],
          );
          const next = plan(rows[0], change);
          if (typeof next === 'object') {
            await client.query(
              `INSERT INTO ${T} (account_id, opt_in, granted, wording_version, locale)
               VALUES ($1, $2, $3, $4, $5)`,
              [accountId, change.optIn, next.granted, next.wordingVersion, next.locale],
            );
          }
          const states = await currentPostgres(client, accountId);
          await client.query('COMMIT');
          return { status: next === 'conflict' ? 'conflict' : 'recorded', states };
        } catch (error) {
          await client.query('ROLLBACK').catch(discard);
          throw error;
        }
      }),
  };
}

/** The opt-in store on the accounts module's database. */
export function optInStore(database: AccountsStore): OptInStore {
  if (database.kind === 'memory') return memoryStore(database.db);
  const pool = database.pool;
  return postgresStore(() => pool.connect());
}

// Account deletion and export (PRV-05, S-33) -----------------------------------------

/**
 * Deletes every opt-in record of the account on the caller's transaction. The delete
 * trigger (0005) allows it only for the account named in the transaction-local setting
 * `picto.purge_account`, so it is set first; it ends with the transaction.
 */
export async function deleteAccountOptIns(client: SqlClient, accountId: string): Promise<number> {
  await client.query(`SELECT set_config('picto.purge_account', $1, true)`, [accountId]);
  return (await client.query(`DELETE FROM ${T} WHERE account_id = $1`, [accountId])).rowCount ?? 0;
}

export function exportAccountOptInsMemory(
  db: MemoryAccountsDatabase,
  accountId: string,
): OptInRecordExport[] {
  return table(db)
    .filter((r) => r['account_id'] === accountId)
    .map(toExport);
}

export async function exportAccountOptInsPostgres(
  client: SqlClient,
  accountId: string,
): Promise<OptInRecordExport[]> {
  const { rows } = await client.query(
    `SELECT opt_in, granted, wording_version, locale, recorded_at FROM ${T}
     WHERE account_id = $1 ORDER BY id`,
    [accountId],
  );
  return rows.map(toExport);
}
