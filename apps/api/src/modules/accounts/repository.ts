// Account deletion (ADR-0083 point 7, PRV-05). The delete flow (data-rights.ts, S-33) calls
// deleteAccount with the photo and PDF services, so the bucket files go first, every row of
// the account goes in one transaction, and the files of records stored meanwhile go after it
// (S33-8); deleteAccountMemory does the same for the in-memory
// store of tests and DB-less dev runs.
import { deleteAccountAiKeys } from './ai-keys.js';
import type { MemoryAccountsDatabase } from './better-auth.js';
import { deleteAccountChildData, type DeletedChildData } from './children.js';
import { deleteAccountOptIns } from './opt-ins.js';
import type { StoredFile } from './photo-files.js';
import { accountPhotoFiles, deleteAccountPhotoRows } from './photos.js';
import { accountPdfFiles, deleteAccountPdfRows } from './routine-pdfs.js';
import { deleteAccountRoutineVersions } from './routine-versions.js';
import { AUTH_TABLES } from './settings.js';
import { deleteAccountSymbolChoices, type DeletedSymbolChoices } from './symbol-choices.js';

/** The part of `pg.Client` / `pg.PoolClient` used here. */
export interface SqlClient {
  query(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

export interface SqlPool {
  /** `release(true)` destroys the connection instead of returning it to the pool (pg). */
  connect(): Promise<SqlClient & { release(destroy?: boolean): void }>;
}

export interface DeletedAuthData extends DeletedChildData, DeletedSymbolChoices {
  users: number;
  sessions: number;
  passkeys: number;
  accounts: number;
  /** Magic links requested for the account's email and not used yet. */
  pendingLinks: number;
  /** Passkey registration challenges of the user. */
  challenges: number;
  /** Opt-in consent records (S-21). */
  optInRecords: number;
  /** The parent's own AI key (ADR-0089). */
  aiKeys: number;
  /** Routine versions (S-23). */
  routineVersions: number;
  /** Named snapshots of routine versions (S-29). */
  routineSnapshots: number;
  /** Photo records (S-26). */
  photos: number;
  /** Stored PDF records (S-25). */
  pdfs: number;
}

const T = AUTH_TABLES;
// Verification values are JSON written by Better Auth; pg_input_is_valid (PostgreSQL 16+)
// skips any row that is not, instead of failing the deletion.
export const JSON_VALUE = `CASE WHEN pg_input_is_valid(value, 'jsonb') THEN value::jsonb END`;

/**
 * Deletes the user, sessions, passkeys, provider accounts, pending links, passkey
 * challenges, child profiles and child consents (S-20), opt-in records (S-21), symbol
 * choices and defaults (S-10), routine versions (S-23) and their snapshot names (S-29), photo records (S-26) and stored PDF records (S-25) of one user. Runs on the caller's
 * client and does not commit: call it inside a transaction.
 */
export async function deleteAccountAuthData(
  client: SqlClient,
  userId: string,
): Promise<DeletedAuthData> {
  const { rows } = await client.query(`SELECT email FROM ${T.user} WHERE id = $1 FOR UPDATE`, [
    userId,
  ]);
  const email = rows[0]?.['email'];
  const n = async (sql: string, values: unknown[]) =>
    (await client.query(sql, values)).rowCount ?? 0;

  // Symbol choices and routine versions first: they reference the child profiles.
  const symbolChoices = await deleteAccountSymbolChoices(client, userId);
  const { routineVersions, routineSnapshots } = await deleteAccountRoutineVersions(client, userId);
  // Photo records (S-26); deleteAccount deletes their bucket files around this transaction.
  const { photos } = await deleteAccountPhotoRows(client, userId);
  // Stored PDF records (S-25); their bucket files likewise.
  const { pdfs } = await deleteAccountPdfRows(client, userId);
  const children = await deleteAccountChildData(client, userId);
  const optInRecords = await deleteAccountOptIns(client, userId);
  const aiKeys = await deleteAccountAiKeys(client, userId);
  const pendingLinks =
    typeof email === 'string'
      ? await n(
          `DELETE FROM ${T.verification}
           WHERE (${JSON_VALUE})->>'type' = 'magic-link' AND lower((${JSON_VALUE})->>'email') = lower($1)`,
          [email],
        )
      : 0;
  const challenges = await n(
    `DELETE FROM ${T.verification} WHERE (${JSON_VALUE})->'userData'->>'id' = $1`,
    [userId],
  );
  const sessions = await n(`DELETE FROM ${T.session} WHERE "userId" = $1`, [userId]);
  const passkeys = await n(`DELETE FROM ${T.passkey} WHERE "userId" = $1`, [userId]);
  const accounts = await n(`DELETE FROM ${T.account} WHERE "userId" = $1`, [userId]);
  const users = await n(`DELETE FROM ${T.user} WHERE id = $1`, [userId]);
  return {
    users,
    sessions,
    passkeys,
    accounts,
    pendingLinks,
    challenges,
    optInRecords,
    aiKeys,
    routineVersions,
    routineSnapshots,
    photos,
    pdfs,
    ...children,
    ...symbolChoices,
  };
}

const verificationValue = (value: unknown): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(String(value));
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/**
 * The in-memory store's deleteAccountAuthData (tests and DB-less dev runs, S-33): every row of
 * the user in every table (the account tables carry `account_id`, Better Auth's `userId`), the
 * user, and the user's pending links and passkey challenges. Synchronous, so no other request
 * sees half of it.
 */
export function deleteAccountMemory(db: MemoryAccountsDatabase, userId: string): void {
  const user = db[T.user]?.find((u) => u['id'] === userId);
  const email = typeof user?.['email'] === 'string' ? user['email'].toLowerCase() : undefined;
  const ofUser = (table: string, row: Record<string, unknown>): boolean => {
    if (row['account_id'] === userId || row['userId'] === userId) return true;
    if (table === T.user) return row['id'] === userId;
    if (table !== T.verification) return false;
    const value = verificationValue(row['value']);
    const data = value['userData'];
    const linkEmail = typeof value['email'] === 'string' ? value['email'].toLowerCase() : '';
    return (
      (value['type'] === 'magic-link' && email !== undefined && linkEmail === email) ||
      (typeof data === 'object' &&
        data !== null &&
        (data as Record<string, unknown>)['id'] === userId)
    );
  };
  for (const [table, rows] of Object.entries(db)) {
    const kept = rows.filter((row) => !ofUser(table, row));
    rows.splice(0, rows.length, ...kept);
  }
}

/** The account's photo or stored PDF files in the private bucket (S-26, S-25). */
export interface AccountFiles {
  /** Deletes the bucket object of every record of the account. */
  deleteAccountFiles(accountId: string): Promise<void>;
  /** Deletes the bucket objects of these records; succeeds for objects already gone. */
  deleteFiles(files: readonly StoredFile[]): Promise<void>;
}

/**
 * The rows are deleted, but deleting the bucket objects of the records listed in the
 * transaction failed afterwards (S33-8). `deleted` is what the transaction removed.
 */
export class AccountFilesLeftError extends Error {
  override name = 'AccountFilesLeftError';
  constructor(
    readonly deleted: DeletedAuthData,
    override readonly cause: unknown,
  ) {
    super('account-files-left');
  }
}

/**
 * deleteAccountAuthData in its own transaction, with the account's bucket files (S33-8):
 * 1. The files of every photo and PDF record are deleted, with no transaction open; when that
 *    fails nothing else is deleted and the deletion can run again.
 * 2. The transaction locks the user row. An upload's record insert then waits on that lock (its
 *    foreign key) and fails once the user is gone, and the upload deletes its own file. The
 *    records stored between step 1 and the lock are listed on this transaction's own client, so
 *    nothing inside it waits for another pool connection (S-33 review), and every row goes.
 * 3. After COMMIT the listed records' files are deleted. A failure there cannot roll back: it
 *    throws AccountFilesLeftError with what was deleted, after trying both kinds of file.
 */
export async function deleteAccount(
  pool: SqlPool,
  userId: string,
  files: { photoFiles: AccountFiles; pdfFiles: AccountFiles },
): Promise<DeletedAuthData> {
  await files.photoFiles.deleteAccountFiles(userId);
  await files.pdfFiles.deleteAccountFiles(userId);
  const client = await pool.connect();
  let deleted: DeletedAuthData;
  let photos: StoredFile[];
  let pdfs: StoredFile[];
  try {
    await client.query('BEGIN');
    await client.query(`SELECT id FROM ${T.user} WHERE id = $1 FOR UPDATE`, [userId]);
    photos = await accountPhotoFiles(client, userId);
    pdfs = await accountPdfFiles(client, userId);
    deleted = await deleteAccountAuthData(client, userId);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  // Mostly objects step 1 deleted already; S3 deletes succeed for those.
  const results = await Promise.allSettled([
    files.photoFiles.deleteFiles(photos),
    files.pdfFiles.deleteFiles(pdfs),
  ]);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw new AccountFilesLeftError(deleted, failed.reason);
  return deleted;
}
