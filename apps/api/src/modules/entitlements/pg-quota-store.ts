// PostgreSQL quota store (S11-1, SEC-4): per-account counts that survive a restart and work
// across API processes, plus a total cap per kind across all accounts, so many new accounts
// cannot run up the GPU or provider bill. Fixed windows aligned to the epoch, like the
// in-memory store (a 1-day window resets at 00:00 UTC).
//
// `consume` runs in one transaction: it counts the total first, then the account, each with
// `INSERT ... ON CONFLICT DO UPDATE ... WHERE used < max`, which locks the row, so parallel
// calls can never overshoot. When the account is over its limit the transaction rolls back,
// so the total is not counted for a refused call. Nothing here logs.
import type { QuotaDecision, QuotaKind, QuotaLimit, QuotaStore } from '@picto/llm';

export interface QuotaSqlClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  release(): void;
}

export interface QuotaPool {
  connect(): Promise<QuotaSqlClient>;
}

export interface PgQuotaStoreOptions {
  pool: QuotaPool;
  /** Per-account limit per kind. */
  limits: Partial<Record<QuotaKind, QuotaLimit>>;
  /** Total calls per kind and window across all accounts (same window as `limits`). */
  totals: Partial<Record<QuotaKind, number>>;
  now?: () => number;
}

const COUNT_TOTAL = `
  INSERT INTO quota_totals AS t (kind, window_start, used) VALUES ($1, $2, 1)
  ON CONFLICT (kind, window_start) DO UPDATE SET used = t.used + 1 WHERE t.used < $3
  RETURNING used`;

const COUNT_ACCOUNT = `
  INSERT INTO quota_usage AS u (account_id, kind, window_start, used) VALUES ($1, $2, $3, 1)
  ON CONFLICT (account_id, kind, window_start) DO UPDATE SET used = u.used + 1 WHERE u.used < $4
  RETURNING used`;

export function createPgQuotaStore(options: PgQuotaStoreOptions): QuotaStore {
  const now = options.now ?? Date.now;
  let lastCleanup = 0;

  const window = (kind: QuotaKind) => {
    const limit = options.limits[kind];
    if (!limit) throw new Error(`No quota limit configured for ${kind}`);
    const start = Math.floor(now() / limit.windowMs) * limit.windowMs;
    return { limit, start: new Date(start), resetsAt: new Date(start + limit.windowMs) };
  };

  const transaction = async <T>(work: (client: QuotaSqlClient) => Promise<T>): Promise<T> => {
    const client = await options.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  };

  /** Deletes windows that ended over a day ago, at most once an hour. */
  const cleanup = async (client: QuotaSqlClient, before: Date) => {
    if (now() - lastCleanup < 60 * 60 * 1000) return;
    lastCleanup = now();
    const cutoff = new Date(before.getTime() - 24 * 60 * 60 * 1000);
    await client.query('DELETE FROM quota_usage WHERE window_start < $1', [cutoff]);
    await client.query('DELETE FROM quota_totals WHERE window_start < $1', [cutoff]);
  };

  class Refused extends Error {}

  return {
    async consume(userId, kind): Promise<QuotaDecision> {
      const { limit, start, resetsAt } = window(kind);
      const total = options.totals[kind] ?? Number.MAX_SAFE_INTEGER;
      try {
        return await transaction(async (client) => {
          await cleanup(client, start);
          const counted = await client.query(COUNT_TOTAL, [kind, start, total]);
          if (counted.rows.length === 0) throw new Refused();
          const mine = await client.query(COUNT_ACCOUNT, [userId, kind, start, limit.max]);
          const used = Number(mine.rows[0]?.['used'] ?? Number.NaN);
          if (!Number.isFinite(used)) throw new Refused();
          return { allowed: true, remaining: Math.max(0, limit.max - used), resetsAt };
        });
      } catch (error) {
        if (error instanceof Refused) return { allowed: false, remaining: 0, resetsAt };
        throw error;
      }
    },

    async refund(userId, kind, decision) {
      const limit = options.limits[kind];
      if (!limit || !decision.allowed) return;
      const start = new Date(decision.resetsAt.getTime() - limit.windowMs);
      // Ignored once the window has ended, and never below zero.
      if (now() >= decision.resetsAt.getTime()) return;
      await transaction(async (client) => {
        await client.query(
          `UPDATE quota_usage SET used = used - 1
           WHERE account_id = $1 AND kind = $2 AND window_start = $3 AND used > 0`,
          [userId, kind, start],
        );
        await client.query(
          `UPDATE quota_totals SET used = used - 1
           WHERE kind = $1 AND window_start = $2 AND used > 0`,
          [kind, start],
        );
      });
    },
  };
}
