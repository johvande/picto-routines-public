// Routine version storage (S-23, DM-03): every routine edit is kept as a version. Version 1
// is the parsed draft; each edit appends the next version, and only on the latest one, so an
// edit made on an older screen (another tab) is refused instead of silently undoing a newer
// edit. Rows are reached only for the parent's own child: another parent's routine is "not
// found". Documents are stored as given; the routines module builds them (edits.ts). Nothing
// here logs: documents hold labels, which are user data (ANL-01).
// Two stores, like the child profiles: PostgreSQL and the in-memory store of tests.
import type { AccountsStore } from './account-data.js';
import type { MemoryAccountsDatabase } from './better-auth.js';
import { CHILD_TABLES, ChildNotFoundError } from './children.js';
import type { SqlClient } from './repository.js';

export const ROUTINE_VERSIONS_TABLE = CHILD_TABLES.routineVersion;

/** One routine of the logged-in parent's child. */
export interface RoutineKey {
  accountId: string;
  childId: string;
  routineId: string;
}

/** A routine document (routine.schema.json) as stored. */
export type RoutineDocument = Record<string, unknown>;

export interface RoutineVersionStore {
  /**
   * Stores version 1. ChildNotFoundError for an unknown child or another parent's child;
   * RoutineExistsError when the routine ID is taken.
   */
  create(key: RoutineKey, document: RoutineDocument): Promise<void>;
  /**
   * The latest version, or null when the routine is not the parent's child's.
   * RoutineUnreadableError when the stored document is not a JSON object.
   */
  latest(key: RoutineKey): Promise<{ version: number; document: RoutineDocument } | null>;
  /**
   * Stores `baseVersion + 1` when `baseVersion` is the latest version and answers the new
   * version; 'conflict' when a newer version exists; 'not-found' for another parent's routine.
   */
  append(
    key: RoutineKey,
    baseVersion: number,
    document: RoutineDocument,
  ): Promise<number | 'conflict' | 'not-found'>;
  /** The child's routines with their latest version, last changed first (S-29). */
  list(key: ChildKey): Promise<RoutineSummary[]>;
  /** Whether the routine has a version for the parent's child, without reading documents. */
  exists(key: RoutineKey): Promise<boolean>;
  /** Every version, newest first, with its name; null when the routine is not the parent's. */
  history(key: RoutineKey): Promise<RoutineVersionInfo[] | null>;
  /** One version, or null. RoutineUnreadableError when it is not a JSON object. */
  version(
    key: RoutineKey,
    version: number,
  ): Promise<{ version: number; document: RoutineDocument } | null>;
  /** Deletes every version and name of the routine. False when it is not the parent's. */
  remove(key: RoutineKey): Promise<boolean>;
  /**
   * Names one version (S-29), replacing its name; 'name-taken' when another version of the
   * routine has that name, 'not-found' for an unknown version or another parent's routine.
   */
  setName(
    key: RoutineKey,
    version: number,
    name: string,
  ): Promise<'ok' | 'name-taken' | 'not-found'>;
  /** Removes the name of one version. False when it had none or is not the parent's. */
  clearName(key: RoutineKey, version: number): Promise<boolean>;
}

/** The logged-in parent's child. */
export interface ChildKey {
  accountId: string;
  childId: string;
}

/** One routine in the child's list (S-29). */
export interface RoutineSummary {
  routineId: string;
  /** The latest version and its document (validate before reading: a DB read of JSONB). */
  version: number;
  document: unknown;
  versionCount: number;
  /** When version 1 and the latest version were stored. */
  createdAt: Date;
  updatedAt: Date;
  /** Snapshot names of the routine's versions, oldest version first. */
  names: string[];
}

/** One version in a routine's history (S-29). */
export interface RoutineVersionInfo {
  version: number;
  savedAt: Date;
  document: unknown;
  name: string | null;
}

export class RoutineExistsError extends Error {
  override name = 'RoutineExistsError';
  constructor() {
    super('routine-exists');
  }
}

/** A stored version that is not a JSON object: an unreadable row, not a missing routine. */
export class RoutineUnreadableError extends Error {
  override name = 'RoutineUnreadableError';
  constructor() {
    super('routine-unreadable');
  }
}

/** One version in export-my-data. */
export interface RoutineVersionExport {
  version: number;
  savedAt: string;
  routine: RoutineDocument;
  /** The stored PDF of this version (S-25): its entry in the child's `pdfs` and file in the ZIP. */
  pdfId?: string;
  /** The snapshot name the parent gave this version (S-29). */
  name?: string;
}

/** Stored PDF IDs by `<routine ID>/<version>` (routine-pdfs.ts), to link versions to PDFs. */
export type PdfIdsByRoutineVersion = ReadonlyMap<string, string>;

/** One routine in export-my-data: every version, oldest first. */
export interface RoutineExport {
  versions: RoutineVersionExport[];
}

type Row = Record<string, unknown>;
const R = ROUTINE_VERSIONS_TABLE;
const S = CHILD_TABLES.routineSnapshot;
const P = CHILD_TABLES.profile;
const NAME_UNIQUE = 'routine_snapshots_name_unique';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHILD_FK = 'routine_versions_child_fk';
const UNIQUE_VIOLATION = '23505';

const validKey = (key: RoutineKey) => UUID.test(key.childId) && UUID.test(key.routineId);

const toDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0);

const isDocument = (value: unknown): value is RoutineDocument =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const errorCode = (error: unknown) =>
  typeof error === 'object' && error !== null
    ? {
        code: (error as { code?: unknown }).code,
        constraint: (error as { constraint?: unknown }).constraint,
      }
    : {};

// In memory --------------------------------------------------------------------------

const table = (db: MemoryAccountsDatabase, name: string): Row[] => (db[name] ??= []);

function memoryStore(db: MemoryAccountsDatabase): RoutineVersionStore {
  const rows = () => table(db, R);
  const owns = (key: RoutineKey) =>
    table(db, P).some((p) => p['id'] === key.childId && p['account_id'] === key.accountId);
  const versionsOf = (key: RoutineKey) =>
    rows().filter(
      (r) =>
        r['routine_id'] === key.routineId &&
        r['child_id'] === key.childId &&
        r['account_id'] === key.accountId,
    );
  const snapshots = () => table(db, S);
  const namesOf = (key: RoutineKey) =>
    snapshots().filter(
      (n) =>
        n['routine_id'] === key.routineId &&
        n['child_id'] === key.childId &&
        n['account_id'] === key.accountId,
    );
  const latestRow = (key: RoutineKey) =>
    versionsOf(key).reduce<Row | undefined>(
      (best, r) => (best && Number(best['version']) >= Number(r['version']) ? best : r),
      undefined,
    );
  // Stored as a copy, read as a copy: like JSONB, a caller cannot change a stored version.
  const put = (key: RoutineKey, version: number, document: RoutineDocument) =>
    rows().push({
      routine_id: key.routineId,
      version,
      child_id: key.childId,
      account_id: key.accountId,
      workspace_id: null,
      document: structuredClone(document),
      created_at: new Date(),
    });

  return {
    create(key, document) {
      if (!owns(key)) return Promise.reject(new ChildNotFoundError());
      if (rows().some((r) => r['routine_id'] === key.routineId)) {
        return Promise.reject(new RoutineExistsError());
      }
      put(key, 1, document);
      return Promise.resolve();
    },
    latest(key) {
      const row = owns(key) ? latestRow(key) : undefined;
      if (!row) return Promise.resolve(null);
      const document: unknown = row['document'];
      if (!isDocument(document)) return Promise.reject(new RoutineUnreadableError());
      return Promise.resolve({
        version: Number(row['version']),
        document: structuredClone(document),
      });
    },
    append(key, baseVersion, document) {
      const row = owns(key) ? latestRow(key) : undefined;
      if (!row) return Promise.resolve('not-found' as const);
      if (Number(row['version']) !== baseVersion) return Promise.resolve('conflict' as const);
      put(key, baseVersion + 1, document);
      return Promise.resolve(baseVersion + 1);
    },
    list(child) {
      const ids = new Set(
        rows()
          .filter((r) => r['child_id'] === child.childId && r['account_id'] === child.accountId)
          .map((r) => String(r['routine_id'])),
      );
      const out: RoutineSummary[] = [];
      for (const routineId of ids) {
        const key = { ...child, routineId };
        const versions = versionsOf(key).sort(
          (a, b) => Number(a['version']) - Number(b['version']),
        );
        const first = versions[0];
        const last = versions[versions.length - 1];
        if (!first || !last) continue;
        out.push({
          routineId,
          version: Number(last['version']),
          document: structuredClone(last['document']),
          versionCount: versions.length,
          createdAt: toDate(first['created_at']),
          updatedAt: toDate(last['created_at']),
          names: namesOf(key)
            .sort((a, b) => Number(a['version']) - Number(b['version']))
            .map((n) => String(n['name'])),
        });
      }
      return Promise.resolve(out.sort(lastChangedFirst));
    },
    exists(key) {
      return Promise.resolve(owns(key) && versionsOf(key).length > 0);
    },
    history(key) {
      if (!owns(key)) return Promise.resolve(null);
      const versions = versionsOf(key);
      if (versions.length === 0) return Promise.resolve(null);
      const names = namesOf(key);
      return Promise.resolve(
        versions
          .map((r) => ({
            version: Number(r['version']),
            savedAt: toDate(r['created_at']),
            document: structuredClone(r['document']),
            name: nameOf(names, Number(r['version'])),
          }))
          .sort((a, b) => b.version - a.version),
      );
    },
    version(key, version) {
      const row = owns(key)
        ? versionsOf(key).find((r) => Number(r['version']) === version)
        : undefined;
      if (!row) return Promise.resolve(null);
      const document: unknown = row['document'];
      if (!isDocument(document)) return Promise.reject(new RoutineUnreadableError());
      return Promise.resolve({ version, document: structuredClone(document) });
    },
    remove(key) {
      if (!owns(key) || versionsOf(key).length === 0) return Promise.resolve(false);
      const drop = (r: Row) =>
        r['routine_id'] === key.routineId &&
        r['child_id'] === key.childId &&
        r['account_id'] === key.accountId;
      removeWhere(snapshots(), drop);
      removeWhere(rows(), drop);
      return Promise.resolve(true);
    },
    setName(key, version, name) {
      const exists = owns(key) && versionsOf(key).some((r) => Number(r['version']) === version);
      if (!exists) return Promise.resolve('not-found' as const);
      const names = namesOf(key);
      if (names.some((n) => n['name'] === name && Number(n['version']) !== version)) {
        return Promise.resolve('name-taken' as const);
      }
      const current = names.find((n) => Number(n['version']) === version);
      if (current) {
        current['name'] = name;
        current['created_at'] = new Date();
      } else {
        snapshots().push({
          routine_id: key.routineId,
          version,
          child_id: key.childId,
          account_id: key.accountId,
          workspace_id: null,
          name,
          created_at: new Date(),
        });
      }
      return Promise.resolve('ok' as const);
    },
    clearName(key, version) {
      if (!owns(key)) return Promise.resolve(false);
      const removed = removeWhere(
        snapshots(),
        (n) =>
          n['routine_id'] === key.routineId &&
          n['child_id'] === key.childId &&
          n['account_id'] === key.accountId &&
          Number(n['version']) === version,
      );
      return Promise.resolve(removed > 0);
    },
  };
}

const lastChangedFirst = (a: RoutineSummary, b: RoutineSummary) =>
  b.updatedAt.getTime() - a.updatedAt.getTime() ||
  b.createdAt.getTime() - a.createdAt.getTime() ||
  a.routineId.localeCompare(b.routineId);

const nameOf = (names: Row[], version: number): string | null => {
  const row = names.find((n) => Number(n['version']) === version);
  return row ? String(row['name']) : null;
};

const removeWhere = (rows: Row[], drop: (row: Row) => boolean) => {
  const kept = rows.filter((r) => !drop(r));
  const removed = rows.length - kept.length;
  rows.splice(0, rows.length, ...kept);
  return removed;
};

// PostgreSQL -------------------------------------------------------------------------

function postgresStore(
  connect: () => Promise<SqlClient & { release(): void }>,
): RoutineVersionStore {
  const run = async <T>(work: (client: SqlClient) => Promise<T>): Promise<T> => {
    const client = await connect();
    try {
      return await work(client);
    } finally {
      client.release();
    }
  };
  const exists = async (client: SqlClient, key: RoutineKey) =>
    (
      await client.query(
        `SELECT 1 FROM ${R} WHERE routine_id = $1 AND child_id = $2 AND account_id = $3 LIMIT 1`,
        [key.routineId, key.childId, key.accountId],
      )
    ).rows.length > 0;

  return {
    create: async (key, document) => {
      if (!validKey(key)) throw new ChildNotFoundError();
      await run(async (client) => {
        try {
          // Inserts only for the parent's own child: the SELECT finds nothing otherwise.
          const { rowCount } = await client.query(
            `INSERT INTO ${R} (routine_id, version, child_id, account_id, document)
             SELECT $1, 1, id, account_id, $4::jsonb FROM ${P} WHERE id = $2 AND account_id = $3`,
            [key.routineId, key.childId, key.accountId, JSON.stringify(document)],
          );
          if ((rowCount ?? 0) === 0) throw new ChildNotFoundError();
        } catch (error) {
          const { code, constraint } = errorCode(error);
          if (code === UNIQUE_VIOLATION) throw new RoutineExistsError();
          if (code === '23503' && constraint === CHILD_FK) throw new ChildNotFoundError();
          throw error;
        }
      });
    },
    latest: (key) =>
      validKey(key)
        ? run(async (client) => {
            const { rows } = await client.query(
              `SELECT version, document FROM ${R}
               WHERE routine_id = $1 AND child_id = $2 AND account_id = $3
               ORDER BY version DESC LIMIT 1`,
              [key.routineId, key.childId, key.accountId],
            );
            const row = rows[0];
            if (!row) return null;
            // Validate at the boundary: a stored document is always a JSON object (the table
            // checks it too), so anything else is an unreadable row, not a missing routine.
            if (!isDocument(row['document'])) throw new RoutineUnreadableError();
            return { version: Number(row['version']), document: row['document'] };
          })
        : Promise.resolve(null),
    append: (key, baseVersion, document) =>
      validKey(key)
        ? run(async (client) => {
            // Only on the latest version; a concurrent append of the same version loses on the
            // primary key and is a conflict.
            const { rows } = await client.query(
              `INSERT INTO ${R} (routine_id, version, child_id, account_id, document)
               SELECT routine_id, version + 1, child_id, account_id, $5::jsonb FROM ${R} r
                WHERE r.routine_id = $1 AND r.child_id = $2 AND r.account_id = $3
                  AND r.version = $4
                  AND NOT EXISTS (SELECT 1 FROM ${R} n WHERE n.routine_id = $1 AND n.version > $4)
               ON CONFLICT (routine_id, version) DO NOTHING
               RETURNING version`,
              [key.routineId, key.childId, key.accountId, baseVersion, JSON.stringify(document)],
            );
            const row = rows[0];
            if (row) return Number(row['version']);
            return (await exists(client, key)) ? 'conflict' : 'not-found';
          })
        : Promise.resolve('not-found' as const),
    list: (child) =>
      UUID.test(child.childId)
        ? run(async (client) => {
            // The latest version of each routine with its first time, count and names.
            const { rows } = await client.query(
              `SELECT l.routine_id, l.version, l.document, l.created_at AS updated_at,
                      f.created_at, f.version_count,
                      COALESCE((SELECT array_agg(s.name ORDER BY s.version) FROM ${S} s
                                 WHERE s.routine_id = l.routine_id AND s.account_id = $2), '{}') AS names
                 FROM (SELECT DISTINCT ON (routine_id) routine_id, version, document, created_at
                         FROM ${R} WHERE child_id = $1 AND account_id = $2
                        ORDER BY routine_id, version DESC) l
                 JOIN (SELECT routine_id, min(created_at) AS created_at, count(*) AS version_count
                         FROM ${R} WHERE child_id = $1 AND account_id = $2
                        GROUP BY routine_id) f USING (routine_id)`,
              [child.childId, child.accountId],
            );
            return rows
              .map((row) => ({
                routineId: String(row['routine_id']),
                version: Number(row['version']),
                document: row['document'],
                versionCount: Number(row['version_count']),
                createdAt: toDate(row['created_at']),
                updatedAt: toDate(row['updated_at']),
                names: Array.isArray(row['names']) ? row['names'].map(String) : [],
              }))
              .sort(lastChangedFirst);
          })
        : Promise.resolve([]),
    exists: (key) =>
      validKey(key) ? run((client) => exists(client, key)) : Promise.resolve(false),
    history: (key) =>
      validKey(key)
        ? run(async (client) => {
            const { rows } = await client.query(
              `SELECT r.version, r.document, r.created_at, s.name FROM ${R} r
                 LEFT JOIN ${S} s ON s.routine_id = r.routine_id AND s.version = r.version
                WHERE r.routine_id = $1 AND r.child_id = $2 AND r.account_id = $3
                ORDER BY r.version DESC`,
              [key.routineId, key.childId, key.accountId],
            );
            if (rows.length === 0) return null;
            return rows.map((row) => ({
              version: Number(row['version']),
              savedAt: toDate(row['created_at']),
              document: row['document'],
              name: typeof row['name'] === 'string' ? row['name'] : null,
            }));
          })
        : Promise.resolve(null),
    version: (key, version) =>
      validKey(key)
        ? run(async (client) => {
            const { rows } = await client.query(
              `SELECT document FROM ${R}
                WHERE routine_id = $1 AND child_id = $2 AND account_id = $3 AND version = $4`,
              [key.routineId, key.childId, key.accountId, version],
            );
            const row = rows[0];
            if (!row) return null;
            if (!isDocument(row['document'])) throw new RoutineUnreadableError();
            return { version, document: row['document'] };
          })
        : Promise.resolve(null),
    remove: (key) =>
      validKey(key)
        ? run(async (client) => {
            // The names go with their versions (ON DELETE CASCADE).
            const { rowCount } = await client.query(
              `DELETE FROM ${R} WHERE routine_id = $1 AND child_id = $2 AND account_id = $3`,
              [key.routineId, key.childId, key.accountId],
            );
            return (rowCount ?? 0) > 0;
          })
        : Promise.resolve(false),
    setName: (key, version, name) =>
      validKey(key)
        ? run(async (client) => {
            try {
              // Only on a version of the parent's own routine: the SELECT finds nothing otherwise.
              const { rows } = await client.query(
                `INSERT INTO ${S} (routine_id, version, child_id, account_id, name)
                 SELECT routine_id, version, child_id, account_id, $5 FROM ${R}
                  WHERE routine_id = $1 AND child_id = $2 AND account_id = $3 AND version = $4
                 ON CONFLICT (routine_id, version)
                   DO UPDATE SET name = EXCLUDED.name, created_at = now()
                 RETURNING version`,
                [key.routineId, key.childId, key.accountId, version, name],
              );
              return rows[0] ? ('ok' as const) : ('not-found' as const);
            } catch (error) {
              const { code, constraint } = errorCode(error);
              if (code === UNIQUE_VIOLATION && constraint === NAME_UNIQUE) {
                return 'name-taken' as const;
              }
              throw error;
            }
          })
        : Promise.resolve('not-found' as const),
    clearName: (key, version) =>
      validKey(key)
        ? run(async (client) => {
            const { rowCount } = await client.query(
              `DELETE FROM ${S}
                WHERE routine_id = $1 AND child_id = $2 AND account_id = $3 AND version = $4`,
              [key.routineId, key.childId, key.accountId, version],
            );
            return (rowCount ?? 0) > 0;
          })
        : Promise.resolve(false),
  };
}

/** The routine version store on the accounts module's database. */
export function routineVersionStore(database: AccountsStore): RoutineVersionStore {
  if (database.kind === 'memory') return memoryStore(database.db);
  const pool = database.pool;
  return postgresStore(() => pool.connect());
}

// Account deletion and export (PRV-05, S-33) -----------------------------------------

/** Deletes every routine version of the account on the caller's transaction. */
export async function deleteAccountRoutineVersions(
  client: SqlClient,
  accountId: string,
): Promise<{ routineVersions: number; routineSnapshots: number }> {
  // Names first: they reference the versions.
  const snapshots = await client.query(`DELETE FROM ${S} WHERE account_id = $1`, [accountId]);
  const { rowCount } = await client.query(`DELETE FROM ${R} WHERE account_id = $1`, [accountId]);
  return { routineVersions: rowCount ?? 0, routineSnapshots: snapshots.rowCount ?? 0 };
}

/** Routines of the account's children by internal child ID, for export-my-data. */
export type RoutinesByChild = Map<string, RoutineExport[]>;

function group(
  rows: Row[],
  pdfIds: PdfIdsByRoutineVersion,
  names: ReadonlyMap<string, string>,
): RoutinesByChild {
  const sorted = [...rows].sort(
    (a, b) =>
      toDate(a['created_at']).getTime() - toDate(b['created_at']).getTime() ||
      String(a['routine_id']).localeCompare(String(b['routine_id'])) ||
      Number(a['version']) - Number(b['version']),
  );
  const byRoutine = new Map<string, { childId: string; versions: RoutineVersionExport[] }>();
  for (const row of sorted) {
    const id = String(row['routine_id']);
    const entry = byRoutine.get(id) ?? { childId: String(row['child_id']), versions: [] };
    // Without internal IDs, like the rest of the export: the routine, child and workspace
    // references are left out of the document.
    const routine: RoutineDocument = isDocument(row['document']) ? { ...row['document'] } : {};
    delete routine['id'];
    delete routine['childId'];
    delete routine['workspaceId'];
    const version = Number(row['version']);
    const pdfId = pdfIds.get(`${id}/${version}`);
    const name = names.get(`${id}/${version}`);
    entry.versions.push({
      version,
      savedAt: toDate(row['created_at']).toISOString(),
      routine,
      ...(pdfId === undefined ? {} : { pdfId }),
      ...(name === undefined ? {} : { name }),
    });
    byRoutine.set(id, entry);
  }
  const byChild: RoutinesByChild = new Map();
  for (const { childId, versions } of byRoutine.values()) {
    versions.sort((a, b) => a.version - b.version);
    byChild.set(childId, [...(byChild.get(childId) ?? []), { versions }]);
  }
  return byChild;
}

/** Snapshot names by `<routine ID>/<version>`. */
const namesByVersion = (rows: Row[]): Map<string, string> =>
  new Map(
    rows.map((n) => [`${String(n['routine_id'])}/${Number(n['version'])}`, String(n['name'])]),
  );

export function exportAccountRoutinesMemory(
  db: MemoryAccountsDatabase,
  accountId: string,
  pdfIds: PdfIdsByRoutineVersion = new Map(),
): RoutinesByChild {
  return group(
    table(db, R).filter((r) => r['account_id'] === accountId),
    pdfIds,
    namesByVersion(table(db, S).filter((n) => n['account_id'] === accountId)),
  );
}

export async function exportAccountRoutinesPostgres(
  client: SqlClient,
  accountId: string,
  pdfIds: PdfIdsByRoutineVersion = new Map(),
): Promise<RoutinesByChild> {
  const { rows } = await client.query(
    `SELECT routine_id, version, child_id, document, created_at FROM ${R}
     WHERE account_id = $1 ORDER BY created_at, routine_id, version`,
    [accountId],
  );
  const snapshots = await client.query(
    `SELECT routine_id, version, name FROM ${S} WHERE account_id = $1`,
    [accountId],
  );
  return group(rows, pdfIds, namesByVersion(snapshots.rows));
}

/** One stored routine version as is, for the export ZIP's `routines/` folder (S-33). */
export interface StoredRoutineVersion {
  routineId: string;
  version: number;
  /** The routine document exactly as stored, IDs included, so it validates against the schema. */
  document: RoutineDocument;
}

const stored = (rows: Row[]): StoredRoutineVersion[] =>
  rows
    .filter((row) => isDocument(row['document']))
    .map((row) => ({
      routineId: String(row['routine_id']),
      version: Number(row['version']),
      document: row['document'] as RoutineDocument,
    }))
    .sort((a, b) => a.routineId.localeCompare(b.routineId) || a.version - b.version);

/** Every version of every routine of the account, by routine ID then version (S-33). */
export async function exportAccountRoutineDocuments(
  database: AccountsStore,
  accountId: string,
): Promise<StoredRoutineVersion[]> {
  if (database.kind === 'memory') {
    return stored(table(database.db, R).filter((r) => r['account_id'] === accountId));
  }
  const client = await database.pool.connect();
  try {
    const { rows } = await client.query(
      `SELECT routine_id, version, document FROM ${R} WHERE account_id = $1`,
      [accountId],
    );
    return stored(rows);
  } finally {
    client.release();
  }
}
