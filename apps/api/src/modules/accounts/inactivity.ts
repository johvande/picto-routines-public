// Inactivity purge (PRV-05, SEC-6). An account with no login for a year is deleted, with a
// warning email 30 days before. "Login" is `lastLoginAt`, which a new session and the daily
// session refresh both set, so a parent who keeps using the app is never warned; an account
// that never logged in counts from `createdAt`.
//
// Each run, for the oldest inactive accounts first:
// - no warning since the last login: send one, naming the deletion date (a year after the last
//   login, but never sooner than 30 days after the warning), and record it once sent;
// - a warning since the last login, and that date has passed: delete the account through the
//   same purge as "Delete my account" (files, rows, caches, then the confirmation email).
// A failed email leaves no record, so the next run tries again; nothing is deleted without a
// recorded warning. Runs hold a PostgreSQL advisory lock, so two at once do not both act.
// Log lines carry counts and error names only.
import type { DataRights } from './data-rights.js';
import type { InactivityWarningMessage } from './email.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Delete after this many days without login; warn this many days before. */
export const INACTIVITY_DELETE_AFTER_DAYS = 365;
export const INACTIVITY_WARNING_DAYS = 30;

/** At most this many accounts per run; the next run takes the rest. */
const BATCH = 200;

// Arbitrary constant, different from the migration lock.
const LOCK_KEY = 5_050_002;

export interface InactivitySqlClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  release(): void;
}

export interface InactivityPurgeOptions {
  pool: { connect(): Promise<InactivitySqlClient> };
  dataRights: Pick<DataRights, 'deleteAccount'>;
  emailSender: { sendInactivityWarning(message: InactivityWarningMessage): Promise<void> };
  /** Public origin of the web app; the warning links to its login page. */
  publicUrl: string;
  log: (line: string) => void;
  now?: () => Date;
  /** Accounts handled per run (default 200); tests set a small number. */
  batch?: number;
}

export interface InactivityRunResult {
  /** False when another run held the lock. */
  ran: boolean;
  warned: number;
  deleted: number;
  failed: number;
}

const asDate = (value: unknown): Date | null =>
  value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;

export function createInactivityPurge(options: InactivityPurgeOptions) {
  const now = options.now ?? (() => new Date());
  const batch = options.batch ?? BATCH;
  const loginUrl = new URL('/login', new URL(options.publicUrl).origin).toString();
  const errorName = (error: unknown) => (error instanceof Error ? error.name : 'error');

  async function run(): Promise<InactivityRunResult> {
    const result: InactivityRunResult = { ran: false, warned: 0, deleted: 0, failed: 0 };
    const client = await options.pool.connect();
    try {
      const lock = await client.query('SELECT pg_try_advisory_lock($1) AS locked', [LOCK_KEY]);
      if (lock.rows[0]?.['locked'] !== true) return result;
      result.ran = true;
      try {
        await purge(client, result);
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
      }
    } finally {
      client.release();
    }
    if (result.warned + result.deleted + result.failed > 0) {
      options.log(
        `accounts: inactivity run: ${result.warned} warned, ${result.deleted} deleted, ${result.failed} failed`,
      );
    }
    return result;
  }

  async function purge(client: InactivitySqlClient, result: InactivityRunResult) {
    const t = now();
    const warnFrom = new Date(
      t.getTime() - (INACTIVITY_DELETE_AFTER_DAYS - INACTIVITY_WARNING_DAYS) * DAY_MS,
    );
    // Only accounts with something to do now: no warning for this stretch of inactivity yet,
    // or due for deletion. Warned accounts still inside their 30 days are left out, so they
    // cannot fill every batch while later accounts wait.
    const deleteFrom = new Date(t.getTime() - INACTIVITY_DELETE_AFTER_DAYS * DAY_MS);
    const warnedFrom = new Date(t.getTime() - INACTIVITY_WARNING_DAYS * DAY_MS);
    const { rows } = await client.query(
      `SELECT u.id, u.email, u.locale, COALESCE(u."lastLoginAt", u."createdAt") AS last_active,
              w.warned_at
         FROM auth_user u
         LEFT JOIN account_inactivity_warnings w ON w.account_id = u.id
        WHERE COALESCE(u."lastLoginAt", u."createdAt") < $1
          AND (w.warned_at IS NULL
               OR w.warned_at < COALESCE(u."lastLoginAt", u."createdAt")
               OR (COALESCE(u."lastLoginAt", u."createdAt") <= $2 AND w.warned_at <= $3))
        ORDER BY last_active
        LIMIT ${String(batch)}`,
      [warnFrom, deleteFrom, warnedFrom],
    );
    for (const row of rows) {
      const id = String(row['id']);
      const lastActive = asDate(row['last_active']);
      if (!lastActive) continue;
      const warnedAt = asDate(row['warned_at']);
      const user = { id, email: String(row['email']), locale: String(row['locale'] ?? 'nl-BE') };
      try {
        if (!warnedAt || warnedAt < lastActive) {
          const deleteOn = new Date(
            Math.max(
              lastActive.getTime() + INACTIVITY_DELETE_AFTER_DAYS * DAY_MS,
              t.getTime() + INACTIVITY_WARNING_DAYS * DAY_MS,
            ),
          );
          await options.emailSender.sendInactivityWarning({
            to: user.email,
            locale: user.locale,
            loginUrl,
            deleteOn,
          });
          await client.query(
            `INSERT INTO account_inactivity_warnings (account_id, warned_at) VALUES ($1, $2)
             ON CONFLICT (account_id) DO UPDATE SET warned_at = EXCLUDED.warned_at`,
            [id, t],
          );
          result.warned += 1;
          continue;
        }
        const deleteOn = Math.max(
          lastActive.getTime() + INACTIVITY_DELETE_AFTER_DAYS * DAY_MS,
          warnedAt.getTime() + INACTIVITY_WARNING_DAYS * DAY_MS,
        );
        if (t.getTime() < deleteOn) continue;
        // A login since the list was read keeps the account.
        const fresh = await client.query(
          `SELECT COALESCE("lastLoginAt", "createdAt") AS last_active FROM auth_user WHERE id = $1`,
          [id],
        );
        const freshActive = asDate(fresh.rows[0]?.['last_active']);
        if (!freshActive || freshActive.getTime() !== lastActive.getTime()) continue;
        await options.dataRights.deleteAccount(user);
        result.deleted += 1;
      } catch (error) {
        result.failed += 1;
        options.log(`accounts: inactivity step failed (${errorName(error)})`);
      }
    }
  }

  return { run };
}

export type InactivityPurge = ReturnType<typeof createInactivityPurge>;
