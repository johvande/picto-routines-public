// Export and support email change for the login data (ADR-0083 point 7 and A7), for both
// stores: PostgreSQL and the in-memory store of tests and DB-less dev runs.
// - exportAccountAuthData feeds export-my-data (S-33): the account record, passkey
//   metadata, the child profiles with their consents (S-20), symbol choices (S-10) and
//   routines with every version (S-23), photo records (S-26; the files come from
//   PhotoService.exportFiles), stored PDF records (S-25; the files come from
//   RoutinePdfService.exportFiles), the
//   opt-in records (S-21) and the account default symbols (S-10), never keys, counters,
//   credential IDs, tokens or internal IDs.
// - changeAccountEmail is for support, after the manual check of A7. It has no HTTP route.
import type { AccountsDatabase, MemoryAccountsDatabase } from './better-auth.js';
import {
  exportAccountChildDataMemory,
  exportAccountChildDataPostgres,
  type ChildExport,
} from './children.js';
import { normaliseEmailAddress } from './email-address.js';
import {
  exportAccountOptInsMemory,
  exportAccountOptInsPostgres,
  type OptInRecordExport,
} from './opt-ins.js';
import { exportAccountPhotosMemory, exportAccountPhotosPostgres } from './photos.js';
import { JSON_VALUE, type SqlClient, type SqlPool } from './repository.js';
import { exportAccountPdfsMemory, exportAccountPdfsPostgres } from './routine-pdfs.js';
import { exportAccountRoutinesMemory, exportAccountRoutinesPostgres } from './routine-versions.js';
import { AUTH_TABLES } from './settings.js';
import {
  exportAccountSymbolChoicesMemory,
  exportAccountSymbolChoicesPostgres,
  type SymbolChoiceExport,
} from './symbol-choices.js';

export interface PasskeyExport {
  name: string | null;
  createdAt: string | null;
  deviceType: string;
  backedUp: boolean;
}

export interface AccountAuthExport {
  email: string;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
  /** Account language (BCP 47), if stored. */
  language: string | null;
  passkeys: PasskeyExport[];
  /** Child profiles with their consents (S-20), without internal IDs. */
  children: ChildExport[];
  /** Every opt-in consent record (S-21), oldest first, without internal IDs. */
  optIns: OptInRecordExport[];
  /** Account default symbols the parent marked (S-10); child choices sit under `children`. */
  symbolDefaults: SymbolChoiceExport[];
}

export interface EmailChangeResult {
  /** The stored address (domain in punycode). */
  email: string;
  sessionsRevoked: number;
  /** Pending magic links for the old and the new address. */
  pendingLinksDeleted: number;
}

export type EmailChangeErrorCode = 'account-not-found' | 'email-in-use' | 'invalid-email';

export class EmailChangeError extends Error {
  override name = 'EmailChangeError';
  constructor(readonly code: EmailChangeErrorCode) {
    super(code);
  }
}

type Row = Record<string, unknown>;
const T = AUTH_TABLES;

const iso = (value: unknown): string | null => {
  const date =
    value instanceof Date ? value : typeof value === 'string' ? new Date(value) : undefined;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
};

function toExport(
  user: Row,
  passkeys: Row[],
  children: ChildExport[],
  optIns: OptInRecordExport[],
  symbolDefaults: SymbolChoiceExport[],
): AccountAuthExport {
  return {
    email: String(user['email']),
    emailVerified: user['emailVerified'] === true,
    createdAt: iso(user['createdAt']) ?? '',
    updatedAt: iso(user['updatedAt']) ?? '',
    lastLoginAt: iso(user['lastLoginAt']),
    language: typeof user['locale'] === 'string' ? user['locale'] : null,
    passkeys: passkeys.map((p) => ({
      name: typeof p['name'] === 'string' ? p['name'] : null,
      createdAt: iso(p['createdAt']),
      deviceType: String(p['deviceType']),
      backedUp: p['backedUp'] === true,
    })),
    children,
    optIns,
    symbolDefaults,
  };
}

// The ASCII-only rule is deliberate here: it mirrors what the login accepts (S19-5).
const isAsciiAlnum = (c: string) =>
  (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
const LOCAL_SPECIALS = new Set("!#$%&'*+/=?^_`{|}~-");

/** Dot-separated atoms, none empty, each made of the allowed characters. */
const dotAtoms = (text: string, allowed: (c: string) => boolean) =>
  text.split('.').every((atom) => atom.length > 0 && [...atom].every(allowed));

/**
 * No looser than Better Auth's login check (zod `z.email()`, ASCII only), so support cannot
 * move an account to an address that can never get a link: after the domain is in
 * punycode, the local part uses the plain atom characters with single dots, and the domain
 * has at least two labels of letters, digits and hyphens. Non-ASCII local parts stay
 * refused (S19-5).
 */
function newAddress(raw: string): string {
  const email = normaliseEmailAddress(raw).toLowerCase();
  const at = email.indexOf('@');
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const valid =
    at > 0 &&
    email.length <= 254 &&
    dotAtoms(local, (c) => isAsciiAlnum(c) || LOCAL_SPECIALS.has(c)) &&
    domain.includes('.') &&
    dotAtoms(domain, (c) => isAsciiAlnum(c) || c === '-') &&
    domain.split('.').every((label) => !label.startsWith('-') && !label.endsWith('-'));
  if (!valid) throw new EmailChangeError('invalid-email');
  return email;
}

function pendingLinkEmail(value: unknown): string | undefined {
  try {
    const parsed: unknown = JSON.parse(String(value));
    if (typeof parsed !== 'object' || parsed === null) return undefined;
    const record = parsed as Row;
    return record['type'] === 'magic-link' && typeof record['email'] === 'string'
      ? record['email'].toLowerCase()
      : undefined;
  } catch {
    return undefined;
  }
}

// In memory --------------------------------------------------------------------------

const table = (db: MemoryAccountsDatabase, name: string): Row[] => (db[name] ??= []);

function exportMemory(db: MemoryAccountsDatabase, userId: string): AccountAuthExport | null {
  const user = table(db, T.user).find((u) => u['id'] === userId);
  if (!user) return null;
  const choices = exportAccountSymbolChoicesMemory(db, userId);
  const pdfs = exportAccountPdfsMemory(db, userId);
  return toExport(
    user,
    table(db, T.passkey).filter((p) => p['userId'] === userId),
    exportAccountChildDataMemory(
      db,
      userId,
      choices.byChild,
      exportAccountRoutinesMemory(db, userId, pdfs.byRoutineVersion),
      exportAccountPhotosMemory(db, userId),
      pdfs.byChild,
    ),
    exportAccountOptInsMemory(db, userId),
    choices.defaults,
  );
}

/** Synchronous after the checks, so no other request sees a half-done change. */
function changeMemory(
  db: MemoryAccountsDatabase,
  userId: string,
  email: string,
): EmailChangeResult {
  const users = table(db, T.user);
  const user = users.find((u) => u['id'] === userId);
  if (!user) throw new EmailChangeError('account-not-found');
  if (users.some((u) => u['id'] !== userId && String(u['email']).toLowerCase() === email)) {
    throw new EmailChangeError('email-in-use');
  }
  const addresses = new Set([String(user['email']).toLowerCase(), email]);

  const sessions = table(db, T.session);
  const keptSessions = sessions.filter((s) => s['userId'] !== userId);
  const sessionsRevoked = sessions.length - keptSessions.length;
  sessions.splice(0, sessions.length, ...keptSessions);

  const verifications = table(db, T.verification);
  const keptLinks = verifications.filter((v) => {
    const linkEmail = pendingLinkEmail(v['value']);
    return linkEmail === undefined || !addresses.has(linkEmail);
  });
  const pendingLinksDeleted = verifications.length - keptLinks.length;
  verifications.splice(0, verifications.length, ...keptLinks);

  user['email'] = email;
  user['updatedAt'] = new Date();
  return { email, sessionsRevoked, pendingLinksDeleted };
}

// PostgreSQL -------------------------------------------------------------------------

async function exportPostgres(
  client: SqlClient,
  userId: string,
): Promise<AccountAuthExport | null> {
  const { rows } = await client.query(
    `SELECT email, "emailVerified", "createdAt", "updatedAt", "lastLoginAt", locale
     FROM ${T.user} WHERE id = $1`,
    [userId],
  );
  const user = rows[0];
  if (!user) return null;
  const passkeys = await client.query(
    `SELECT name, "createdAt", "deviceType", "backedUp" FROM ${T.passkey}
     WHERE "userId" = $1 ORDER BY "createdAt", name`,
    [userId],
  );
  const choices = await exportAccountSymbolChoicesPostgres(client, userId);
  const pdfs = await exportAccountPdfsPostgres(client, userId);
  return toExport(
    user,
    passkeys.rows,
    await exportAccountChildDataPostgres(
      client,
      userId,
      choices.byChild,
      await exportAccountRoutinesPostgres(client, userId, pdfs.byRoutineVersion),
      await exportAccountPhotosPostgres(client, userId),
      pdfs.byChild,
    ),
    await exportAccountOptInsPostgres(client, userId),
    choices.defaults,
  );
}

const UNIQUE_VIOLATION = '23505';

async function changePostgres(
  pool: SqlPool,
  userId: string,
  email: string,
): Promise<EmailChangeResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT email FROM ${T.user} WHERE id = $1 FOR UPDATE`, [
      userId,
    ]);
    const old = rows[0]?.['email'];
    if (typeof old !== 'string') throw new EmailChangeError('account-not-found');
    const taken = await client.query(
      `SELECT 1 FROM ${T.user} WHERE lower(email) = $1 AND id <> $2`,
      [email, userId],
    );
    if (taken.rows.length > 0) throw new EmailChangeError('email-in-use');

    const sessions = await client.query(`DELETE FROM ${T.session} WHERE "userId" = $1`, [userId]);
    const links = await client.query(
      `DELETE FROM ${T.verification}
       WHERE (${JSON_VALUE})->>'type' = 'magic-link'
         AND lower((${JSON_VALUE})->>'email') IN (lower($1), $2)`,
      [old, email],
    );
    await client.query(`UPDATE ${T.user} SET email = $1, "updatedAt" = $2 WHERE id = $3`, [
      email,
      new Date(),
      userId,
    ]);
    await client.query('COMMIT');
    return {
      email,
      sessionsRevoked: sessions.rowCount ?? 0,
      pendingLinksDeleted: links.rowCount ?? 0,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    // Another account took the address between the check and the update.
    const code = (error as { code?: unknown } | null)?.code;
    if (code === UNIQUE_VIOLATION) throw new EmailChangeError('email-in-use');
    throw error;
  } finally {
    client.release();
  }
}

// Public -----------------------------------------------------------------------------

/** Where the login data lives; `AccountsDatabase` fits, and so does any `SqlPool`. */
export type AccountsStore =
  | AccountsDatabase
  | { kind: 'postgres'; pool: SqlPool }
  | { kind: 'memory'; db: MemoryAccountsDatabase };

/** Login data of one account for export-my-data, or null for an unknown user. */
export async function exportAccountAuthData(
  database: AccountsStore,
  userId: string,
): Promise<AccountAuthExport | null> {
  if (database.kind === 'memory') return exportMemory(database.db, userId);
  const client = await database.pool.connect();
  try {
    // One snapshot, so login and child data match a single moment (S-20 review).
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const data = await exportPostgres(client, userId);
    await client.query('COMMIT');
    return data;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Support email change (A7), in one transaction: revokes all sessions of the user, deletes
 * pending links for the old and the new address and stores the new address (domain in
 * punycode). Throws EmailChangeError for an unknown user, an invalid address or an address
 * that belongs to another account; nothing changes then.
 */
export async function changeAccountEmail(
  database: AccountsStore,
  userId: string,
  newEmail: string,
): Promise<EmailChangeResult> {
  const email = newAddress(newEmail);
  if (database.kind === 'memory') return changeMemory(database.db, userId, email);
  return changePostgres(database.pool, userId, email);
}
