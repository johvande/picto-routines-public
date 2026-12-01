// Opt-in consent records against PostgreSQL (S-21, PRV-04, PRV-06, DM-01): append-only rows
// with account, opt-in, granted or revoked, time, wording version and locale; the current
// state is the latest row; account deletion and export include the rows.
// Runs when PICTO_DATABASE_URL is set (pnpm test:db, CI); skipped otherwise.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import {
  AUTH_TABLES,
  OPT_IN_TABLE,
  OPT_IN_WORDING_VERSIONS,
  deleteAccount,
  deleteAccountAuthData,
  exportAccountAuthData,
  nonEuOptInReader,
  optInStore,
  type OptInChange,
} from './index.js';
import { NO_ACCOUNT_FILES } from './test-support/no-files.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];

const NON_EU = OPT_IN_WORDING_VERSIONS['non-eu-providers'];
const grant: Omit<OptInChange, 'revision'> = {
  optIn: 'non-eu-providers',
  granted: true,
  wordingVersion: NON_EU,
  locale: 'nl',
};
const revoke: Omit<OptInChange, 'revision'> = { ...grant, granted: false, locale: 'en' };

if (databaseUrl) {
  describe('opt-in records (database)', () => {
    const schema = `opt_ins_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;
    const store = () => optInStore({ kind: 'postgres', pool });

    beforeAll(async () => {
      pool = new pg.Pool({
        connectionString: databaseUrl,
        options: `-c search_path=${schema}`,
        max: 4,
      });
      await pool.query(`CREATE SCHEMA ${schema}`);
      const client = await pool.connect();
      try {
        await runMigrations(
          client,
          moduleMigrationSources().filter((s) => s.module === 'accounts'),
        );
      } finally {
        client.release();
      }
    });

    afterAll(async () => {
      // The schema is dropped by the global teardown (vitest.db-teardown.ts, S10-7).
      await pool.end();
    });

    const newUser = async () => {
      const id = `u-${randomBytes(6).toString('hex')}`;
      await pool.query(
        `INSERT INTO ${AUTH_TABLES.user} (id, name, email, "emailVerified") VALUES ($1, '', $2, true)`,
        [id, `${id}@example.org`],
      );
      return id;
    };

    /** Records a change with the revision just read, as from one up-to-date tab. */
    const rec = async (account: string, c: Omit<OptInChange, 'revision'>) => {
      const revision = (await store().current(account))[c.optIn].revision;
      return (await store().record(account, { ...c, revision })).states;
    };

    const rows = async (account: string) =>
      (
        await pool.query(
          `SELECT opt_in, granted, wording_version, locale FROM ${OPT_IN_TABLE}
           WHERE account_id = $1 ORDER BY id`,
          [account],
        )
      ).rows;

    it('holds account, opt-in, granted, wording version, locale and time only', async () => {
      const { rows: columns } = await pool.query(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
        [schema, OPT_IN_TABLE],
      );
      expect(columns.map((r) => [r.column_name, r.data_type, r.is_nullable])).toEqual([
        ['id', 'bigint', 'NO'],
        ['account_id', 'text', 'NO'],
        ['workspace_id', 'uuid', 'YES'],
        ['opt_in', 'text', 'NO'],
        ['granted', 'boolean', 'NO'],
        ['wording_version', 'text', 'NO'],
        ['locale', 'text', 'NO'],
        ['recorded_at', 'timestamp with time zone', 'NO'],
      ]);
    });

    it('starts off, and the latest row is the current state', async () => {
      const a = await newUser();
      expect((await store().current(a))['non-eu-providers'].granted).toBe(false);
      expect((await rec(a, grant))['non-eu-providers']).toEqual({
        granted: true,
        outdatedGrant: false,
        wordingVersion: NON_EU,
        changedAt: expect.any(Date),
        revision: expect.any(Number),
      });
      expect((await rec(a, revoke))['non-eu-providers'].granted).toBe(false);
      expect((await rec(a, grant))['non-eu-providers'].granted).toBe(true);
      expect(await rows(a)).toEqual([
        { opt_in: 'non-eu-providers', granted: true, wording_version: NON_EU, locale: 'nl' },
        { opt_in: 'non-eu-providers', granted: false, wording_version: NON_EU, locale: 'en' },
        { opt_in: 'non-eu-providers', granted: true, wording_version: NON_EU, locale: 'nl' },
      ]);
    });

    it('orders rows by insertion (id), not by time', async () => {
      const a = await newUser();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const granted of [true, false]) {
          await client.query(
            `INSERT INTO ${OPT_IN_TABLE} (account_id, opt_in, granted, wording_version, locale)
             VALUES ($1, 'non-eu-providers', $2, $3, 'nl')`,
            [a, granted, NON_EU],
          );
        }
        await client.query('COMMIT');
      } finally {
        client.release();
      }
      const state = (await store().current(a))['non-eu-providers'];
      const { rows: ids } = await pool.query(
        `SELECT max(id) AS id FROM ${OPT_IN_TABLE} WHERE account_id = $1`,
        [a],
      );
      expect(state.granted).toBe(false);
      expect(state.revision).toBe(Number(ids[0]?.['id']));
    });

    it('revision is 0 without a record and the id of the latest row after one', async () => {
      const a = await newUser();
      expect((await store().current(a))['non-eu-providers'].revision).toBe(0);
      await rec(a, grant);
      const { rows: ids } = await pool.query(
        `SELECT id FROM ${OPT_IN_TABLE} WHERE account_id = $1`,
        [a],
      );
      expect((await store().current(a))['non-eu-providers'].revision).toBe(Number(ids[0]?.['id']));
      expect((await store().current(a))['model-improvement'].revision).toBe(0);
    });

    it('a change with a stale revision (requests reordered) is refused and writes nothing', async () => {
      const a = await newUser();
      await rec(a, grant);
      const seen = (await store().current(a))['non-eu-providers'].revision;
      // The revoke sent second arrives first; the grant sent first then arrives with the
      // revision it saw before the revoke.
      expect((await store().record(a, { ...revoke, revision: seen })).status).toBe('recorded');
      const late = await store().record(a, { ...grant, locale: 'en', revision: seen });
      expect(late.status).toBe('conflict');
      expect(late.states['non-eu-providers'].granted).toBe(false);
      expect(await rows(a)).toHaveLength(2);
    });

    it('two concurrent opposite writes with the same revision: one succeeds, one gets a conflict', async () => {
      for (let round = 0; round < 10; round += 1) {
        const a = await newUser();
        await rec(a, grant);
        const seen = (await store().current(a))['non-eu-providers'].revision;
        const results = await Promise.all([
          store().record(a, { ...revoke, revision: seen }),
          store().record(a, { ...grant, locale: 'en', revision: seen }),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual(['conflict', 'recorded']);
        expect(await rows(a)).toHaveLength(2);
        // Whichever won is the current state; the loser wrote nothing.
        const won = results[0]?.status === 'recorded' ? 'revoke' : 'grant';
        expect((await store().current(a))['non-eu-providers'].granted).toBe(won === 'grant');
      }
    });

    it("a revoke stores the server's current wording version", async () => {
      const a = await newUser();
      await rec(a, grant);
      await rec(a, { ...revoke, wordingVersion: 'non-eu-providers-draft-0' });
      expect((await rows(a))[1]).toMatchObject({ granted: false, wording_version: NON_EU });
    });

    it('records a repeated grant in another language as a new row', async () => {
      const a = await newUser();
      await rec(a, grant);
      await rec(a, { ...grant, locale: 'en' });
      await rec(a, { ...grant, locale: 'en' });
      expect((await rows(a)).map((r) => r['locale'])).toEqual(['nl', 'en']);
    });

    it('adds no row when nothing changes, and none for a revoke without a grant', async () => {
      const a = await newUser();
      await rec(a, revoke);
      await rec(a, grant);
      await rec(a, grant);
      expect(await rows(a)).toHaveLength(1);
    });

    it('does not count a grant to older wording', async () => {
      const a = await newUser();
      await pool.query(
        `INSERT INTO ${OPT_IN_TABLE} (account_id, opt_in, granted, wording_version, locale)
         VALUES ($1, 'non-eu-providers', true, 'non-eu-providers-draft-0', 'nl')`,
        [a],
      );
      expect(await nonEuOptInReader(store()).nonEuAllowed(a)).toBe(false);
      expect((await store().current(a))['non-eu-providers'].outdatedGrant).toBe(true);
    });

    it('keeps accounts apart', async () => {
      const a = await newUser();
      const b = await newUser();
      await rec(a, grant);
      expect(await nonEuOptInReader(store()).nonEuAllowed(b)).toBe(false);
    });

    it('is append-only: an update is refused', async () => {
      const a = await newUser();
      await rec(a, grant);
      await expect(
        pool.query(`UPDATE ${OPT_IN_TABLE} SET granted = false WHERE account_id = $1`, [a]),
      ).rejects.toThrow(/append-only/);
    });

    // Append-only in the database itself (0005), not only in the app.
    it('refuses a plain DELETE of opt-in rows', async () => {
      const a = await newUser();
      await rec(a, grant);
      await expect(
        pool.query(`DELETE FROM ${OPT_IN_TABLE} WHERE account_id = $1`, [a]),
      ).rejects.toThrow(/append-only/);
      expect(await rows(a)).toHaveLength(1);
    });

    it('refuses a DELETE while the purge setting names another account', async () => {
      const a = await newUser();
      const b = await newUser();
      await rec(a, grant);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('picto.purge_account', $1, true)`, [b]);
        await expect(
          client.query(`DELETE FROM ${OPT_IN_TABLE} WHERE account_id = $1`, [a]),
        ).rejects.toThrow(/append-only/);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
      expect(await rows(a)).toHaveLength(1);
    });

    it('refuses TRUNCATE', async () => {
      const a = await newUser();
      await rec(a, grant);
      await expect(pool.query(`TRUNCATE ${OPT_IN_TABLE}`)).rejects.toThrow(/append-only/);
      expect(await rows(a)).toHaveLength(1);
    });

    it('stores the server time, not a recorded_at sent by the client', async () => {
      const a = await newUser();
      const before = (await pool.query('SELECT clock_timestamp() AS t')).rows[0].t as Date;
      await pool.query(
        `INSERT INTO ${OPT_IN_TABLE} (account_id, opt_in, granted, wording_version, locale, recorded_at)
         VALUES ($1, 'non-eu-providers', true, $2, 'nl', '2000-01-01T00:00:00Z')`,
        [a, NON_EU],
      );
      const { rows: stored } = await pool.query(
        `SELECT recorded_at FROM ${OPT_IN_TABLE} WHERE account_id = $1`,
        [a],
      );
      expect((stored[0]?.recorded_at as Date).getTime()).toBeGreaterThanOrEqual(before.getTime());
    });

    it('deleting the user row cascades to its opt-in rows only', async () => {
      const a = await newUser();
      const b = await newUser();
      await rec(a, grant);
      await rec(b, grant);
      await pool.query(`DELETE FROM ${AUTH_TABLES.user} WHERE id = $1`, [a]);
      expect(await rows(a)).toEqual([]);
      expect(await rows(b)).toHaveLength(1);
    });

    // Fail closed, as 0005 documents: the cascade checks the setting only after the last
    // user row's trigger set it, so delete one account per statement (PRV-05 purge, S-33).
    it('refuses one statement that deletes several users with opt-in rows', async () => {
      const a = await newUser();
      const b = await newUser();
      await rec(a, grant);
      await rec(b, grant);
      await expect(
        pool.query(`DELETE FROM ${AUTH_TABLES.user} WHERE id = ANY($1)`, [[a, b]]),
      ).rejects.toThrow(/append-only/);
      expect(await rows(a)).toHaveLength(1);
      expect(await rows(b)).toHaveLength(1);
    });

    it('the purge setting does not outlive the deleting transaction', async () => {
      const a = await newUser();
      const c = await newUser();
      await rec(a, grant);
      await rec(c, grant);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await deleteAccountAuthData(client, a);
        await client.query('COMMIT');
        const { rows: setting } = await client.query(
          `SELECT current_setting('picto.purge_account', true) AS v`,
        );
        expect(setting[0]?.['v'] ?? '').toBe('');
        // A setting for c from an earlier transaction of this session does not hold either.
        await client.query('BEGIN');
        await client.query(`SELECT set_config('picto.purge_account', $1, true)`, [c]);
        await client.query('COMMIT');
        await expect(
          client.query(`DELETE FROM ${OPT_IN_TABLE} WHERE account_id = $1`, [c]),
        ).rejects.toThrow(/append-only/);
      } finally {
        client.release();
      }
      expect(await rows(a)).toEqual([]);
      expect(await rows(c)).toHaveLength(1);
    });

    it.each([
      ['an unknown opt-in', 'marketing', 'v1', 'nl'],
      ['an unknown locale', 'non-eu-providers', 'v1', 'fr'],
      ['an empty version', 'non-eu-providers', '', 'nl'],
      ['a 65-character version', 'non-eu-providers', 'v'.repeat(65), 'nl'],
      ['a version with a space', 'non-eu-providers', 'v 1', 'nl'],
    ])('refuses %s', async (_label, optIn, version, locale) => {
      const a = await newUser();
      await expect(
        pool.query(
          `INSERT INTO ${OPT_IN_TABLE} (account_id, opt_in, granted, wording_version, locale)
           VALUES ($1, $2, true, $3, $4)`,
          [a, optIn, version, locale],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('deleteAccount removes the opt-in records with the login data', async () => {
      const a = await newUser();
      const b = await newUser();
      for (const account of [a, b]) {
        await rec(account, grant);
        await rec(account, revoke);
      }
      expect(await deleteAccount(pool, a, NO_ACCOUNT_FILES)).toMatchObject({
        users: 1,
        optInRecords: 2,
      });
      expect(await rows(a)).toEqual([]);
      expect(await rows(b)).toHaveLength(2);
    });

    it('a rolled back deletion keeps the opt-in records', async () => {
      const a = await newUser();
      await rec(a, grant);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await deleteAccountAuthData(client, a);
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
      expect(await rows(a)).toHaveLength(1);
    });

    it('export lists every record, oldest first, without internal IDs', async () => {
      const a = await newUser();
      await rec(a, grant);
      await rec(a, revoke);
      const data = await exportAccountAuthData({ kind: 'postgres', pool }, a);
      expect(data?.optIns).toEqual([
        {
          optIn: 'non-eu-providers',
          granted: true,
          wordingVersion: NON_EU,
          locale: 'nl',
          recordedAt: expect.any(String),
        },
        {
          optIn: 'non-eu-providers',
          granted: false,
          wordingVersion: NON_EU,
          locale: 'en',
          recordedAt: expect.any(String),
        },
      ]);
      // No internal row IDs or account IDs in the records.
      expect(JSON.stringify(data?.optIns)).not.toMatch(/"id"|account|workspace/);
      expect(JSON.stringify(data?.optIns)).not.toContain(a);
    });
  });
} else {
  describe.skip('opt-in records (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
