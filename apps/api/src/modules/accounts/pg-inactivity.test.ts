// Inactivity purge against PostgreSQL (PRV-05, SEC-6), with the real account deletion and a
// memory bucket. Runs when PICTO_DATABASE_URL is set (pnpm test:db, CI); skipped otherwise.
// The schema is dropped by the global teardown (vitest.db-teardown.ts).
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import {
  DevMailbox,
  createAccounts,
  createInactivityPurge,
  memoryPhotoFiles,
  type Accounts,
} from './index.js';
import { seedAccountData } from './test-support/account-seed.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];
const TEST_ONLY_AUTH_SECRET = 'test-only-auth-secret-not-for-any-real-deployment';
const DAY = 24 * 60 * 60 * 1000;

if (databaseUrl) {
  describe('inactivity purge (database)', () => {
    const schema = `inactivity_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;
    let accounts: Accounts;
    const mailbox = new DevMailbox({ log: () => undefined });
    const lines: string[] = [];
    let t = new Date('2027-12-01T09:00:00Z');

    const purge = (batch?: number) =>
      createInactivityPurge({
        ...(batch === undefined ? {} : { batch }),
        pool,
        dataRights: accounts.dataRights,
        emailSender: mailbox,
        publicUrl: 'https://picto.example',
        log: (line) => lines.push(line),
        now: () => t,
      });

    const addUser = async (id: string, lastLoginAt: Date | null, createdAt: Date) => {
      await pool.query(
        `INSERT INTO auth_user (id, name, email, "emailVerified", "createdAt", "updatedAt",
           "lastLoginAt", locale)
         VALUES ($1, '', $2, true, $3, $3, $4, 'nl-BE')`,
        [id, `${id}@example.org`, createdAt, lastLoginAt],
      );
    };
    const exists = async (id: string) =>
      (await pool.query('SELECT 1 FROM auth_user WHERE id = $1', [id])).rows.length === 1;
    const login = (id: string, at: Date) =>
      pool.query(`UPDATE auth_user SET "lastLoginAt" = $2 WHERE id = $1`, [id, at]);
    const daysAgo = (n: number) => new Date(t.getTime() - n * DAY);

    beforeAll(async () => {
      pool = new pg.Pool({
        connectionString: databaseUrl,
        options: `-c search_path=${schema},public`,
        max: 4,
      });
      await pool.query(`CREATE SCHEMA ${schema}`);
      const c = await pool.connect();
      try {
        await runMigrations(c, moduleMigrationSources());
      } finally {
        c.release();
      }
      accounts = createAccounts({
        database: { kind: 'postgres', pool },
        secret: TEST_ONLY_AUTH_SECRET,
        publicUrl: 'https://picto.example',
        emailSender: mailbox,
        log: () => undefined,
        photoFiles: memoryPhotoFiles(),
      });
    });

    afterAll(async () => {
      await pool.end();
    });

    beforeEach(async () => {
      t = new Date('2027-12-01T09:00:00Z');
      mailbox.clear();
      lines.length = 0;
      await pool.query('DELETE FROM auth_user');
    });

    it('leaves active accounts alone and warns after 335 days without login', async () => {
      await addUser('active', daysAgo(10), daysAgo(800));
      await addUser('almost', daysAgo(334), daysAgo(800));
      await addUser('stale', daysAgo(336), daysAgo(800));
      expect(await purge().run()).toEqual({ ran: true, warned: 1, deleted: 0, failed: 0 });
      const [warning] = mailbox.inactivityWarnings();
      expect(mailbox.inactivityWarnings()).toHaveLength(1);
      expect(warning?.to).toBe('stale@example.org');
      expect(warning?.loginUrl).toBe('https://picto.example/login');
      // A year after the last login: 365 - 336 = 29 days from now, but never under 30 days.
      expect(warning?.deleteOn.toISOString()).toBe(new Date(t.getTime() + 30 * DAY).toISOString());
      expect(lines).toEqual(['accounts: inactivity run: 1 warned, 0 deleted, 0 failed']);
      expect(lines.join('\n')).not.toContain('example.org');
    });

    it('counts from the sign-up date for an account that never logged in', async () => {
      await addUser('never', null, daysAgo(400));
      expect((await purge().run()).warned).toBe(1);
    });

    it('warns once, then deletes everything after 30 days, with the deletion email', async () => {
      await addUser('stale', daysAgo(340), daysAgo(800));
      await seedAccountData({ kind: 'postgres', pool }, 'stale', {
        photos: accounts.photos!,
        pdfs: accounts.pdfs!,
      });
      await purge().run();
      // A second run the same day sends nothing new.
      expect(await purge().run()).toEqual({ ran: true, warned: 0, deleted: 0, failed: 0 });
      t = new Date(t.getTime() + 29 * DAY);
      expect((await purge().run()).deleted).toBe(0);
      expect(await exists('stale')).toBe(true);
      t = new Date(t.getTime() + 1 * DAY + 1000);
      expect(await purge().run()).toEqual({ ran: true, warned: 0, deleted: 1, failed: 0 });
      expect(await exists('stale')).toBe(false);
      const children = await pool.query(`SELECT 1 FROM child_profiles WHERE account_id = 'stale'`);
      expect(children.rows).toEqual([]);
      const warnings = await pool.query(`SELECT 1 FROM account_inactivity_warnings`);
      expect(warnings.rows).toEqual([]);
      expect(mailbox.accountDeletedNotices().map((m) => m.to)).toEqual(['stale@example.org']);
    });

    it('keeps the account when the parent logs in after the warning, and warns anew later', async () => {
      await addUser('back', daysAgo(340), daysAgo(800));
      await purge().run();
      await login('back', new Date(t.getTime() + 5 * DAY));
      t = new Date(t.getTime() + 40 * DAY);
      expect(await purge().run()).toEqual({ ran: true, warned: 0, deleted: 0, failed: 0 });
      expect(await exists('back')).toBe(true);
      // Another 335 days without login: a new warning, not a deletion.
      t = new Date(t.getTime() + 335 * DAY);
      expect(await purge().run()).toEqual({ ran: true, warned: 1, deleted: 0, failed: 0 });
      expect(mailbox.inactivityWarnings()).toHaveLength(2);
    });

    it('never deletes without a sent warning: a failed email is tried again next run', async () => {
      await addUser('stale', daysAgo(500), daysAgo(800));
      const failing = createInactivityPurge({
        pool,
        dataRights: accounts.dataRights,
        emailSender: {
          sendInactivityWarning: () => Promise.reject(new Error('stale@example.org')),
        },
        publicUrl: 'https://picto.example',
        log: (line) => lines.push(line),
        now: () => t,
      });
      expect(await failing.run()).toEqual({ ran: true, warned: 0, deleted: 0, failed: 1 });
      expect(lines.join('\n')).not.toContain('example.org');
      t = new Date(t.getTime() + 60 * DAY);
      expect(await failing.run()).toEqual({ ran: true, warned: 0, deleted: 0, failed: 1 });
      expect(await exists('stale')).toBe(true);
      expect((await purge().run()).warned).toBe(1);
    });

    it('skips warned accounts that are still waiting, so later accounts are not starved', async () => {
      await addUser('wait-1', daysAgo(400), daysAgo(500));
      await addUser('wait-2', daysAgo(390), daysAgo(500));
      expect((await purge(2).run()).warned).toBe(2);
      await addUser('later', daysAgo(340), daysAgo(500));
      t = new Date(t.getTime() + DAY);
      // The batch of 2 would be full of the two waiting accounts without the filter.
      expect(await purge(2).run()).toMatchObject({ warned: 1, deleted: 0 });
      t = new Date(t.getTime() + 30 * DAY);
      expect((await purge(2).run()).deleted).toBe(2);
      expect(await exists('later')).toBe(true);
    });

    it('lets only one of two parallel runs act', async () => {
      await addUser('stale', daysAgo(340), daysAgo(800));
      const results = await Promise.all([purge().run(), purge().run()]);
      expect(results.filter((r) => r.ran).length).toBeGreaterThanOrEqual(1);
      expect(mailbox.inactivityWarnings()).toHaveLength(1);
    });
  });
} else {
  describe.skip('inactivity purge (database): PICTO_DATABASE_URL not set', () => {
    it('needs a database', () => {});
  });
}
