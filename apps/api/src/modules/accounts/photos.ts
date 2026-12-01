// Parent photo records (S-26, PIC-09, BE-05): which photo belongs to which child, its media
// type and size, and the bucket object version. The bytes are in the private bucket
// (photo-files.ts). Rows are reached only for the parent's own child: another parent's photo
// is "not found". No file name or other text is ever stored. Nothing here logs.
// Two stores, like the child profiles: PostgreSQL and the in-memory store of tests.
import type { AccountsStore } from './account-data.js';
import type { MemoryAccountsDatabase } from './better-auth.js';
import { CHILD_TABLES, ChildNotFoundError } from './children.js';
import { storedFile, type StoredFile } from './photo-files.js';
import type { SqlClient } from './repository.js';

export const PHOTOS_TABLE = CHILD_TABLES.photo;

/** The logged-in parent's child. */
export interface PhotoKey {
  accountId: string;
  childId: string;
}

export type PhotoContentType = 'image/png' | 'image/jpeg';

export interface NewPhotoRecord {
  /** Random UUID; also the bucket key `photos/<id>`. */
  id: string;
  contentType: PhotoContentType;
  width: number;
  height: number;
  byteSize: number;
  /** Version ID the bucket reported for the put, or null on an unversioned bucket. */
  objectVersion: string | null;
}

export interface PhotoRecord extends NewPhotoRecord {
  childId: string;
  accountId: string;
  createdAt: Date;
}

export interface PhotoMetadataStore {
  count(key: PhotoKey): Promise<number>;
  /** ChildNotFoundError for an unknown child or another parent's child. */
  insert(key: PhotoKey, record: NewPhotoRecord): Promise<PhotoRecord>;
  /** Null for an unknown photo or one of another child or parent. */
  get(key: PhotoKey, photoId: string): Promise<PhotoRecord | null>;
  /** By ID alone: for a signed file URL and for printing (the ID is a random UUID). */
  byId(photoId: string): Promise<PhotoRecord | null>;
  /** The child's photos, newest first. */
  list(key: PhotoKey): Promise<PhotoRecord[]>;
  remove(key: PhotoKey, photoId: string): Promise<boolean>;
  /** Every photo of the account, oldest first (deletion and export). */
  ofAccount(accountId: string): Promise<PhotoRecord[]>;
}

type Row = Record<string, unknown>;
const T = PHOTOS_TABLE;
const P = CHILD_TABLES.profile;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHILD_FK = 'child_photos_child_fk';

const toDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'string' ? value : 0);

/** Validate at the boundary (DB read): a row the checks allow, else it is skipped. */
function toRecord(row: Row): PhotoRecord | null {
  const contentType = row['content_type'];
  if (contentType !== 'image/png' && contentType !== 'image/jpeg') return null;
  const version = row['object_version'];
  return {
    id: String(row['id']),
    childId: String(row['child_id']),
    accountId: String(row['account_id']),
    contentType,
    width: Number(row['width_px']),
    height: Number(row['height_px']),
    byteSize: Number(row['byte_size']),
    objectVersion: typeof version === 'string' ? version : null,
    createdAt: toDate(row['created_at']),
  };
}

const records = (rows: Row[]) => rows.map(toRecord).filter((r): r is PhotoRecord => r !== null);

const newestFirst = (a: PhotoRecord, b: PhotoRecord) =>
  b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id);

// In memory --------------------------------------------------------------------------

const table = (db: MemoryAccountsDatabase, name: string): Row[] => (db[name] ??= []);

function memoryStore(db: MemoryAccountsDatabase): PhotoMetadataStore {
  const rows = () => table(db, T);
  const owns = (key: PhotoKey) =>
    table(db, P).some((p) => p['id'] === key.childId && p['account_id'] === key.accountId);
  const ofKey = (key: PhotoKey) =>
    rows().filter((r) => r['child_id'] === key.childId && r['account_id'] === key.accountId);

  return {
    count: (key) => Promise.resolve(ofKey(key).length),
    insert(key, record) {
      if (!owns(key)) return Promise.reject(new ChildNotFoundError());
      const row = {
        id: record.id,
        child_id: key.childId,
        account_id: key.accountId,
        workspace_id: null,
        content_type: record.contentType,
        width_px: record.width,
        height_px: record.height,
        byte_size: record.byteSize,
        object_version: record.objectVersion,
        created_at: new Date(),
      };
      rows().push(row);
      return Promise.resolve(toRecord(row) as PhotoRecord);
    },
    get(key, photoId) {
      const row = ofKey(key).find((r) => r['id'] === photoId);
      return Promise.resolve(row ? toRecord(row) : null);
    },
    byId(photoId) {
      const row = rows().find((r) => r['id'] === photoId);
      return Promise.resolve(row ? toRecord(row) : null);
    },
    list: (key) => Promise.resolve(records(ofKey(key)).sort(newestFirst)),
    remove(key, photoId) {
      const all = rows();
      const at = all.findIndex(
        (r) =>
          r['id'] === photoId && r['child_id'] === key.childId && r['account_id'] === key.accountId,
      );
      if (at < 0) return Promise.resolve(false);
      all.splice(at, 1);
      return Promise.resolve(true);
    },
    ofAccount: (accountId) =>
      Promise.resolve(
        records(rows().filter((r) => r['account_id'] === accountId)).sort((a, b) =>
          newestFirst(b, a),
        ),
      ),
  };
}

// PostgreSQL -------------------------------------------------------------------------

const COLUMNS = `id, child_id, account_id, content_type, width_px, height_px, byte_size,
  object_version, created_at`;

function postgresStore(
  connect: () => Promise<SqlClient & { release(): void }>,
): PhotoMetadataStore {
  const run = async <T>(work: (client: SqlClient) => Promise<T>): Promise<T> => {
    const client = await connect();
    try {
      return await work(client);
    } finally {
      client.release();
    }
  };
  const validKey = (key: PhotoKey) => UUID.test(key.childId);

  return {
    count: (key) =>
      validKey(key)
        ? run(async (client) => {
            const { rows } = await client.query(
              `SELECT count(*)::int AS n FROM ${T} WHERE child_id = $1 AND account_id = $2`,
              [key.childId, key.accountId],
            );
            return Number(rows[0]?.['n'] ?? 0);
          })
        : Promise.resolve(0),
    insert: async (key, record) => {
      if (!validKey(key)) throw new ChildNotFoundError();
      return run(async (client) => {
        try {
          // Inserts only for the parent's own child: the SELECT finds nothing otherwise.
          const { rows } = await client.query(
            `INSERT INTO ${T} (id, child_id, account_id, content_type, width_px, height_px,
               byte_size, object_version)
             SELECT $1, id, account_id, $4, $5, $6, $7, $8 FROM ${P}
              WHERE id = $2 AND account_id = $3
             RETURNING ${COLUMNS}`,
            [
              record.id,
              key.childId,
              key.accountId,
              record.contentType,
              record.width,
              record.height,
              record.byteSize,
              record.objectVersion,
            ],
          );
          const stored = rows[0] ? toRecord(rows[0]) : null;
          if (!stored) throw new ChildNotFoundError();
          return stored;
        } catch (error) {
          const { code, constraint } = (error ?? {}) as { code?: unknown; constraint?: unknown };
          if (code === '23503' && constraint === CHILD_FK) throw new ChildNotFoundError();
          throw error;
        }
      });
    },
    get: (key, photoId) =>
      validKey(key) && UUID.test(photoId)
        ? run(async (client) => {
            const { rows } = await client.query(
              `SELECT ${COLUMNS} FROM ${T} WHERE id = $1 AND child_id = $2 AND account_id = $3`,
              [photoId, key.childId, key.accountId],
            );
            return rows[0] ? toRecord(rows[0]) : null;
          })
        : Promise.resolve(null),
    byId: (photoId) =>
      UUID.test(photoId)
        ? run(async (client) => {
            const { rows } = await client.query(`SELECT ${COLUMNS} FROM ${T} WHERE id = $1`, [
              photoId,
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
            return records(rows);
          })
        : Promise.resolve([]),
    remove: (key, photoId) =>
      validKey(key) && UUID.test(photoId)
        ? run(async (client) => {
            const { rowCount } = await client.query(
              `DELETE FROM ${T} WHERE id = $1 AND child_id = $2 AND account_id = $3`,
              [photoId, key.childId, key.accountId],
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
        return records(rows);
      }),
  };
}

/** The photo record store on the accounts module's database. */
export function photoMetadataStore(database: AccountsStore): PhotoMetadataStore {
  if (database.kind === 'memory') return memoryStore(database.db);
  const pool = database.pool;
  return postgresStore(() => pool.connect());
}

// Account deletion and export (PRV-05, S-33) -----------------------------------------

/**
 * Every photo record's bucket object of the account, read on the caller's client: deleteAccount
 * lists them on its own transaction, so it never waits for a second pool connection (S-33).
 */
export async function accountPhotoFiles(
  client: SqlClient,
  accountId: string,
): Promise<StoredFile[]> {
  const { rows } = await client.query(
    `SELECT id, object_version FROM ${T} WHERE account_id = $1 ORDER BY created_at, id`,
    [accountId],
  );
  return rows.map(storedFile);
}

/** Deletes every photo row of the account on the caller's transaction (files go first). */
export async function deleteAccountPhotoRows(
  client: SqlClient,
  accountId: string,
): Promise<{ photos: number }> {
  const { rowCount } = await client.query(`DELETE FROM ${T} WHERE account_id = $1`, [accountId]);
  return { photos: rowCount ?? 0 };
}

/** One photo in export-my-data; the file itself is in the ZIP (exportAccountPhotoFiles). */
export interface PhotoExport {
  /** The reference the routine documents use for this photo's steps (open question S26-3). */
  photoId: string;
  contentType: PhotoContentType;
  width: number;
  height: number;
  byteSize: number;
  createdAt: string;
}

/** Photos of the account's children by internal child ID, oldest first. */
export type PhotosByChild = Map<string, PhotoExport[]>;

function groupPhotos(rows: Row[]): PhotosByChild {
  const byChild: PhotosByChild = new Map();
  const sorted = records(rows).sort((a, b) => newestFirst(b, a));
  for (const r of sorted) {
    const entry: PhotoExport = {
      photoId: r.id,
      contentType: r.contentType,
      width: r.width,
      height: r.height,
      byteSize: r.byteSize,
      createdAt: r.createdAt.toISOString(),
    };
    byChild.set(r.childId, [...(byChild.get(r.childId) ?? []), entry]);
  }
  return byChild;
}

export function exportAccountPhotosMemory(
  db: MemoryAccountsDatabase,
  accountId: string,
): PhotosByChild {
  return groupPhotos(table(db, T).filter((r) => r['account_id'] === accountId));
}

export async function exportAccountPhotosPostgres(
  client: SqlClient,
  accountId: string,
): Promise<PhotosByChild> {
  const { rows } = await client.query(
    `SELECT ${COLUMNS} FROM ${T} WHERE account_id = $1 ORDER BY created_at, id`,
    [accountId],
  );
  return groupPhotos(rows);
}
