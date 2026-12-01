// PostgreSQL quota store (S11-1, SEC-4). Runs when PICTO_DATABASE_URL is set (pnpm test:db,
// CI); skipped otherwise.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import { createPgQuotaStore } from './pg-quota-store.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];
const DAY = 86_400_000;

if (databaseUrl) {
  describe('PostgreSQL quota store (database)', () => {
    const schema = `quota_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;

    beforeAll(async () => {
      pool = new pg.Pool({
        connectionString: databaseUrl,
        options: `-c search_path=${schema}`,
        max: 8,
      });
      await pool.query(`CREATE SCHEMA ${schema}`);
      const client = await pool.connect();
      try {
        await runMigrations(
          client,
          moduleMigrationSources().filter((s) => ['accounts', 'entitlements'].includes(s.module)),
        );
      } finally {
        client.release();
      }
      for (const id of ['a', 'b', 'c', 'gone']) {
        await pool.query(
          `INSERT INTO auth_user (id, name, email, "emailVerified") VALUES ($1, '', $2, true)`,
          [id, `${id}@example.org`],
        );
      }
    });

    afterAll(async () => {
      // The schema is dropped by the global teardown (vitest.db-teardown.ts, S10-7).
      await pool.end();
    });

    let t = Date.UTC(2026, 10, 30, 10);
    const store = (max: number, total: number) =>
      createPgQuotaStore({
        pool,
        limits: { llm: { max, windowMs: DAY } },
        totals: { llm: total },
        now: () => t,
      });

    it('counts per account and refuses over the limit, until the next window', async () => {
      t = Date.UTC(2026, 10, 30, 10);
      const quota = store(3, 1000);
      const decisions = [];
      for (let i = 0; i < 4; i++) decisions.push(await quota.consume('a', 'llm'));
      expect(decisions.map((d) => [d.allowed, d.remaining])).toEqual([
        [true, 2],
        [true, 1],
        [true, 0],
        [false, 0],
      ]);
      expect(decisions[3]?.resetsAt.toISOString()).toBe('2026-12-01T00:00:00.000Z');
      t = Date.UTC(2026, 11, 1, 0, 0, 1);
      expect((await quota.consume('a', 'llm')).allowed).toBe(true);
    });

    it('keeps counts across store instances (a restart)', async () => {
      t = Date.UTC(2026, 11, 2, 10);
      expect((await store(2, 1000).consume('b', 'llm')).allowed).toBe(true);
      expect((await store(2, 1000).consume('b', 'llm')).allowed).toBe(true);
      expect((await store(2, 1000).consume('b', 'llm')).allowed).toBe(false);
    });

    it('never overshoots under parallel calls, per account and in total', async () => {
      t = Date.UTC(2026, 11, 3, 10);
      const quota = store(5, 7);
      const results = await Promise.all([
        ...Array.from({ length: 10 }, () => quota.consume('a', 'llm')),
        ...Array.from({ length: 10 }, () => quota.consume('b', 'llm')),
      ]);
      const allowed = (from: number, to: number) =>
        results.slice(from, to).filter((d) => d.allowed).length;
      expect(allowed(0, 10)).toBeLessThanOrEqual(5);
      expect(allowed(10, 20)).toBeLessThanOrEqual(5);
      expect(allowed(0, 20)).toBe(7);
    });

    it('refuses every account once the total cap is reached', async () => {
      t = Date.UTC(2026, 11, 4, 10);
      const quota = store(100, 2);
      expect((await quota.consume('a', 'llm')).allowed).toBe(true);
      expect((await quota.consume('b', 'llm')).allowed).toBe(true);
      expect((await quota.consume('c', 'llm')).allowed).toBe(false);
    });

    it('does not count a refused call in the total', async () => {
      t = Date.UTC(2026, 11, 5, 10);
      const quota = store(1, 2);
      expect((await quota.consume('a', 'llm')).allowed).toBe(true);
      expect((await quota.consume('a', 'llm')).allowed).toBe(false);
      // The second call of a did not use the total, so b still gets one.
      expect((await quota.consume('b', 'llm')).allowed).toBe(true);
    });

    it('gives a unit back on refund, in the same window only', async () => {
      t = Date.UTC(2026, 11, 6, 10);
      const quota = store(1, 1000);
      const first = await quota.consume('c', 'llm');
      expect((await quota.consume('c', 'llm')).allowed).toBe(false);
      await quota.refund('c', 'llm', first);
      expect((await quota.consume('c', 'llm')).allowed).toBe(true);
      t = Date.UTC(2026, 11, 7, 10);
      await quota.refund('c', 'llm', first);
      const rows = await pool.query(
        `SELECT used FROM quota_usage WHERE account_id = 'c' AND window_start = $1`,
        [new Date(Date.UTC(2026, 11, 6))],
      );
      expect(rows.rows[0]?.['used']).toBe(1);
    });

    it('deletes the rows with the account', async () => {
      t = Date.UTC(2026, 11, 8, 10);
      await store(5, 1000).consume('gone', 'llm');
      await pool.query(`DELETE FROM auth_user WHERE id = 'gone'`);
      const rows = await pool.query(`SELECT 1 FROM quota_usage WHERE account_id = 'gone'`);
      expect(rows.rows).toEqual([]);
    });

    it('deletes windows that ended over a day ago', async () => {
      t = Date.UTC(2026, 11, 20, 10);
      await store(5, 1000).consume('a', 'llm');
      const old = await pool.query(
        `SELECT count(*)::int AS n FROM quota_usage WHERE window_start < $1`,
        [new Date(Date.UTC(2026, 11, 19))],
      );
      expect(old.rows[0]?.['n']).toBe(0);
      const totals = await pool.query(
        `SELECT count(*)::int AS n FROM quota_totals WHERE window_start < $1`,
        [new Date(Date.UTC(2026, 11, 19))],
      );
      expect(totals.rows[0]?.['n']).toBe(0);
    });
  });
} else {
  describe.skip('PostgreSQL quota store (database): PICTO_DATABASE_URL not set', () => {
    it('needs a database', () => {});
  });
}
