// Stored PDF records (S-25, OFF-01, BE-05): which child, routine and routine version a PDF in
// the private bucket is of, its page count and size, and the bucket object version. The bytes
// are in the private bucket under `pdfs/<id>` (pdf-service.ts). One PDF per routine version:
// the renderer is deterministic (PDF-01), so a second export of the same version is the same
// file. Rows are reached only for the parent's own child. No title, label, file name or other
// routine text is stored here; the routine itself is in routine_versions. Nothing here logs.
// Two stores, like the photos: PostgreSQL and the in-memory store of tests.
import type { AccountsStore } from './account-data.js';
import type { MemoryAccountsDatabase } from './better-auth.js';
import { CHILD_TABLES, ChildNotFoundError } from './children.js';
import { storedFile, type StoredFile } from './photo-files.js';
import type { SqlClient } from './repository.js';

export const ROUTINE_PDFS_TABLE = CHILD_TABLES.pdf;

/** The logged-in parent's child. */
export interface PdfKey {
  accountId: string;
  childId: string;
}

export interface NewRoutinePdf {
  /** Random UUID; also the bucket key `pdfs/<id>`. */
  id: string;
  routineId: string;
  routineVersion: number;
  pageCount: number;
  byteSize: number;
  /** Version ID the bucket reported for the put, or null on an unversioned bucket. */
  objectVersion: string | null;
}

export interface RoutinePdfRecord extends NewRoutinePdf {
  childId: string;
  accountId: string;
  createdAt: Date;
}

export interface RoutinePdfStore {
  /**
   * ChildNotFoundError for an unknown child or another parent's child. When the routine
   * version already has a PDF, nothing is stored and that record is returned: compare its ID.
   */
  insert(key: PdfKey, record: NewRoutinePdf): Promise<RoutinePdfRecord>;
  /** The PDF of one routine version, or null. */
  find(key: PdfKey, routineId: string, routineVersion: number): Promise<RoutinePdfRecord | null>;
  /** Null for an unknown PDF or one of another child or parent. */
  get(key: PdfKey, pdfId: string): Promise<RoutinePdfRecord | null>;
  /** By ID alone: for a signed file URL (the ID is a random UUID). */
  byId(pdfId: string): Promise<RoutinePdfRecord | null>;
  /** The child's PDFs, newest first. */
  list(key: PdfKey): Promise<RoutinePdfRecord[]>;
  remove(key: PdfKey, pdfId: string): Promise<boolean>;
  /** Every PDF of the account, oldest first (deletion and export). */
  ofAccount(accountId: string): Promise<RoutinePdfRecord[]>;
}

type Row = Record<string, unknown>;
const T = ROUTINE_PDFS_TABLE;
const P = CHILD_TABLES.profile;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHILD_FK = 'routine_pdfs_child_fk';

const toDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0);

/** Validate at the boundary (DB read). */
function toRecord(row: Row): RoutinePdfRecord {
  const version = row['object_version'];
  return {
    id: String(row['id']),
    childId: String(row['child_id']),
    accountId: String(row['account_id']),
    routineId: String(row['routine_id']),
    routineVersion: Number(row['routine_version']),
    pageCount: Number(row['page_count']),
    byteSize: Number(row['byte_size']),
    objectVersion: typeof version === 'string' ? version : null,
    createdAt: toDate(row['created_at']),
  };
}

const newestFirst = (a: RoutinePdfRecord, b: RoutinePdfRecord) =>
  b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id);
const oldestFirst = (a: RoutinePdfRecord, b: RoutinePdfRecord) => newestFirst(b, a);

// In memory --------------------------------------------------------------------------

const table = (db: MemoryAccountsDatabase, name: string): Row[] => (db[name] ??= []);

function memoryStore(db: MemoryAccountsDatabase): RoutinePdfStore {
  const rows = () => table(db, T);
  const owns = (key: PdfKey) =>
    table(db, P).some((p) => p['id'] === key.childId && p['account_id'] === key.accountId);
  const ofKey = (key: PdfKey) =>
    rows().filter((r) => r['child_id'] === key.childId && r['account_id'] === key.accountId);
  const findRow = (key: PdfKey, routineId: string, routineVersion: number) =>
    ofKey(key).find(
      (r) => r['routine_id'] === routineId && r['routine_version'] === routineVersion,
    );

  return {
    insert(key, record) {
      if (!owns(key)) return Promise.reject(new ChildNotFoundError());
      const existing = findRow(key, record.routineId, record.routineVersion);
      if (existing) return Promise.resolve(toRecord(existing));
      const row = {
        id: record.id,
        child_id: key.childId,
        account_id: key.accountId,
        workspace_id: null,
        routine_id: record.routineId,
        routine_version: record.routineVersion,
        page_count: record.pageCount,
        byte_size: record.byteSize,
        object_version: record.objectVersion,
        created_at: new Date(),
      };
      rows().push(row);
      return Promise.resolve(toRecord(row));
    },
    find(key, routineId, routineVersion) {
      const row = findRow(key, routineId, routineVersion);
      return Promise.resolve(row ? toRecord(row) : null);
    },
    get(key, pdfId) {
      const row = ofKey(key).find((r) => r['id'] === pdfId);
      return Promise.resolve(row ? toRecord(row) : null);
    },
    byId(pdfId) {
      const row = rows().find((r) => r['id'] === pdfId);
      return Promise.resolve(row ? toRecord(row) : null);
    },
    list: (key) => Promise.resolve(ofKey(key).map(toRecord).sort(newestFirst)),
    remove(key, pdfId) {
      const all = rows();
      const at = all.findIndex(
        (r) =>
          r['id'] === pdfId && r['child_id'] === key.childId && r['account_id'] === key.accountId,
      );
      if (at < 0) return Promise.resolve(false);
      all.splice(at, 1);
      return Promise.resolve(true);
    },
    ofAccount: (accountId) =>
      Promise.resolve(
        rows()
          .filter((r) => r['account_id'] === accountId)
          .map(toRecord)
          .sort(oldestFirst),
      ),
  };
}

// PostgreSQL -------------------------------------------------------------------------

const COLUMNS = `id, child_id, account_id, routine_id, routine_version, page_count, byte_size,
  object_version, created_at`;

function postgresStore(connect: () => Promise<SqlClient & { release(): void }>): RoutinePdfStore {
  const run = async <R>(work: (client: SqlClient) => Promise<R>): Promise<R> => {
    const client = await connect();
    try {
      return await work(client);
    } finally {
      client.release();
    }
  };
  const validKey = (key: PdfKey) => UUID.test(key.childId);
  const findOn = async (client: SqlClient, key: PdfKey, routineId: string, version: number) => {
    const { rows } = await client.query(
      `SELECT ${COLUMNS} FROM ${T}
        WHERE child_id = $1 AND account_id = $2 AND routine_id = $3 AND routine_version = $4`,
      [key.childId, key.accountId, routineId, version],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  };

  return {
    insert: async (key, record) => {
      if (!validKey(key) || !UUID.test(record.routineId)) throw new ChildNotFoundError();
      return run(async (client) => {
        try {
          // Inserts only for the parent's own child: the SELECT finds nothing otherwise. A
          // second PDF of the same version stores nothing (the unique key) and reads the first.
          const { rows } = await client.query(
            `INSERT INTO ${T} (id, child_id, account_id, routine_id, routine_version, page_count,
               byte_size, object_version)
             SELECT $1, id, account_id, $4, $5, $6, $7, $8 FROM ${P}
              WHERE id = $2 AND account_id = $3
             ON CONFLICT (account_id, child_id, routine_id, routine_version) DO NOTHING
             RETURNING ${COLUMNS}`,
            [
              record.id,
              key.childId,
              key.accountId,
              record.routineId,
              record.routineVersion,
              record.pageCount,
              record.byteSize,
              record.objectVersion,
            ],
          );
          if (rows[0]) return toRecord(rows[0]);
          const existing = await findOn(client, key, record.routineId, record.routineVersion);
          if (!existing) throw new ChildNotFoundError();
          return existing;
        } catch (error) {
          const { code, constraint } = (error ?? {}) as { code?: unknown; constraint?: unknown };
          if (code === '23503' && constraint === CHILD_FK) throw new ChildNotFoundError();
          throw error;
        }
      });
    },
    find: (key, routineId, routineVersion) =>
      validKey(key) && UUID.test(routineId)
        ? run((client) => findOn(client, key, routineId, routineVersion))
        : Promise.resolve(null),
    get: (key, pdfId) =>
      validKey(key) && UUID.test(pdfId)
        ? run(async (client) => {
            const { rows } = await client.query(
              `SELECT ${COLUMNS} FROM ${T} WHERE id = $1 AND child_id = $2 AND account_id = $3`,
              [pdfId, key.childId, key.accountId],
            );
            return rows[0] ? toRecord(rows[0]) : null;
          })
        : Promise.resolve(null),
    byId: (pdfId) =>
      UUID.test(pdfId)
        ? run(async (client) => {
            const { rows } = await client.query(`SELECT ${COLUMNS} FROM ${T} WHERE id = $1`, [
              pdfId,
            ]);
            return rows[0] ? toRecord(rows[0]) : null;
          })
        : Promise.resolve(null),
    list: (key) =>
      validKey(key)
        ? run(async (client) => {
            const { rows } = await client.query(
              `SELECT ${COLUMNS} FROM ${T} WHERE child_id = $1 AND account_id = $2
               ORDER BY created_at DESC, id`,
              [key.childId, key.accountId],
            );
            return rows.map(toRecord);
          })
        : Promise.resolve([]),
    remove: (key, pdfId) =>
      validKey(key) && UUID.test(pdfId)
        ? run(async (client) => {
            const { rowCount } = await client.query(
              `DELETE FROM ${T} WHERE id = $1 AND child_id = $2 AND account_id = $3`,
              [pdfId, key.childId, key.accountId],
            );
            return (rowCount ?? 0) > 0;
          })
        : Promise.resolve(false),
    ofAccount: (accountId) =>
      run(async (client) => {
        const { rows } = await client.query(
          `SELECT ${COLUMNS} FROM ${T} WHERE account_id = $1 ORDER BY created_at, id`,
          [accountId],
        );
        return rows.map(toRecord);
      }),
  };
}

/** The stored PDF record store on the accounts module's database. */
export function routinePdfStore(database: AccountsStore): RoutinePdfStore {
  if (database.kind === 'memory') return memoryStore(database.db);
  const pool = database.pool;
  return postgresStore(() => pool.connect());
}

// Account deletion and export (PRV-05, S-33) -----------------------------------------

/** accountPhotoFiles for the stored PDFs: read on deleteAccount's own transaction (S-33). */
export async function accountPdfFiles(client: SqlClient, accountId: string): Promise<StoredFile[]> {
  const { rows } = await client.query(
    `SELECT id, object_version FROM ${T} WHERE account_id = $1 ORDER BY created_at, id`,
    [accountId],
  );
  return rows.map(storedFile);
}

/** Deletes every PDF row of the account on the caller's transaction (files go first). */
export async function deleteAccountPdfRows(
  client: SqlClient,
  accountId: string,
): Promise<{ pdfs: number }> {
  const { rowCount } = await client.query(`DELETE FROM ${T} WHERE account_id = $1`, [accountId]);
  return { pdfs: rowCount ?? 0 };
}

/** One stored PDF in export-my-data; the file itself is in the ZIP (exportFiles). */
export interface PdfExport {
  /** The PDF file's name in the ZIP. */
  pdfId: string;
  /**
   * The version number of the routine it prints. Routine IDs are not exported (S-23): the
   * exported routine version it prints names this entry by `pdfId`.
   */
  routineVersion: number;
  pageCount: number;
  byteSize: number;
  createdAt: string;
}

/** PDFs of the account's children by internal child ID, oldest first. */
export type PdfsByChild = Map<string, PdfExport[]>;

/** The account's PDFs for export-my-data, and their IDs by `<routine ID>/<version>`. */
export interface AccountPdfsExport {
  byChild: PdfsByChild;
  byRoutineVersion: Map<string, string>;
}

function groupPdfs(records: RoutinePdfRecord[]): AccountPdfsExport {
  const byChild: PdfsByChild = new Map();
  const byRoutineVersion = new Map<string, string>();
  for (const r of [...records].sort(oldestFirst)) {
    byRoutineVersion.set(`${r.routineId}/${r.routineVersion}`, r.id);
    const entry: PdfExport = {
      pdfId: r.id,
      routineVersion: r.routineVersion,
      pageCount: r.pageCount,
      byteSize: r.byteSize,
      createdAt: r.createdAt.toISOString(),
    };
    byChild.set(r.childId, [...(byChild.get(r.childId) ?? []), entry]);
  }
  return { byChild, byRoutineVersion };
}

export function exportAccountPdfsMemory(
  db: MemoryAccountsDatabase,
  accountId: string,
): AccountPdfsExport {
  return groupPdfs(
    table(db, T)
      .filter((r) => r['account_id'] === accountId)
      .map(toRecord),
  );
}

export async function exportAccountPdfsPostgres(
  client: SqlClient,
  accountId: string,
): Promise<AccountPdfsExport> {
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM ${T} WHERE account_id = $1 ORDER BY created_at, id`,
    [accountId],
  );
  return groupPdfs(rows.map(toRecord));
}
