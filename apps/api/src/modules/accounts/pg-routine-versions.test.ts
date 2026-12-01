// Routine versions against PostgreSQL (S-23, DM-03, DM-01, PRV-05): one row per version, only
// for the parent's own child, appended only on the latest version (one of two concurrent
// edits wins), deleted with the child and the account, and part of the export without
// internal IDs. Runs when PICTO_DATABASE_URL is set (pnpm test:db, CI); skipped otherwise.
// The schema is dropped by the global teardown (vitest.db-teardown.ts), not here (S10-7).
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import {
  AUTH_TABLES,
  ChildNotFoundError,
  ROUTINE_VERSIONS_TABLE,
  RoutineExistsError,
  childProfileStore,
  deleteAccount,
  exportAccountAuthData,
  routineVersionStore,
} from './index.js';
import { NO_ACCOUNT_FILES } from './test-support/no-files.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];

const doc = (routineId: string, childId: string, label: string) => ({
  schemaVersion: '1.0.0',
  id: routineId,
  childId,
  title: 'Ochtend',
  locale: 'nl-BE',
  steps: [{ id: 's1', conceptId: 'daily.get-up', label, symbol: { kind: 'unresolved' } }],
  layout: { template: 'vertical-strip', paper: { size: 'A4', orientation: 'portrait' } },
});

if (databaseUrl) {
  describe('routine_versions table (database)', () => {
    const schema = `routine_versions_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;
    const database = () => ({ kind: 'postgres' as const, pool });
    const children = () => childProfileStore(database());
    const store = () => routineVersionStore(database());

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

    const newRoutine = async () => {
      const accountId = await newUser();
      const childId = (await children().create(accountId, { nickname: 'Lukas', ageBand: null })).id;
      const routineId = randomUUID();
      const key = { accountId, childId, routineId };
      await store().create(key, doc(routineId, childId, 'Opstaan'));
      return key;
    };

    const count = async (accountId: string) =>
      (
        await pool.query(
          `SELECT count(*)::int AS n FROM ${ROUTINE_VERSIONS_TABLE} WHERE account_id = $1`,
          [accountId],
        )
      ).rows[0].n as number;

    it('has the columns and the primary key of the design', async () => {
      const { rows } = await pool.query(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
        [schema, ROUTINE_VERSIONS_TABLE],
      );
      expect(rows.map((r) => [r.column_name, r.data_type, r.is_nullable])).toEqual([
        ['routine_id', 'uuid', 'NO'],
        ['version', 'integer', 'NO'],
        ['child_id', 'uuid', 'NO'],
        ['account_id', 'text', 'NO'],
        ['workspace_id', 'uuid', 'YES'],
        ['document', 'jsonb', 'NO'],
        ['created_at', 'timestamp with time zone', 'NO'],
      ]);
    });

    it('stores version 1, appends on the latest and reads the latest back', async () => {
      const key = await newRoutine();
      expect(await store().append(key, 1, doc(key.routineId, key.childId, 'Uit bed'))).toBe(2);
      expect(await store().latest(key)).toEqual({
        version: 2,
        document: doc(key.routineId, key.childId, 'Uit bed'),
      });
    });

    it('refuses an append on an older version', async () => {
      const key = await newRoutine();
      await store().append(key, 1, doc(key.routineId, key.childId, 'Uit bed'));
      expect(await store().append(key, 1, doc(key.routineId, key.childId, 'x'))).toBe('conflict');
      expect(await count(key.accountId)).toBe(2);
    });

    it('lets one of two concurrent edits on the same version win', async () => {
      const key = await newRoutine();
      const results = await Promise.all([
        store().append(key, 1, doc(key.routineId, key.childId, 'A')),
        store().append(key, 1, doc(key.routineId, key.childId, 'B')),
      ]);
      expect([...results].sort()).toEqual([2, 'conflict']);
      expect(await count(key.accountId)).toBe(2);
    });

    it("never shows or changes another parent's routine", async () => {
      const key = await newRoutine();
      const stranger = { ...key, accountId: await newUser() };
      expect(await store().latest(stranger)).toBeNull();
      expect(await store().append(stranger, 1, doc(key.routineId, key.childId, 'x'))).toBe(
        'not-found',
      );
      await expect(
        store().create(stranger, doc(randomUUID(), key.childId, 'x')),
      ).rejects.toBeInstanceOf(ChildNotFoundError);
    });

    it('refuses a second version 1 with the same routine ID', async () => {
      const key = await newRoutine();
      await expect(
        store().create(key, doc(key.routineId, key.childId, 'x')),
      ).rejects.toBeInstanceOf(RoutineExistsError);
    });

    it('refuses a document that names another routine or child (fail closed)', async () => {
      const key = await newRoutine();
      await expect(
        pool.query(
          `INSERT INTO ${ROUTINE_VERSIONS_TABLE} (routine_id, version, child_id, account_id, document)
           VALUES ($1, 9, $2, $3, $4::jsonb)`,
          [
            key.routineId,
            key.childId,
            key.accountId,
            JSON.stringify(doc(randomUUID(), key.childId, 'x')),
          ],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('deletes the versions with the child', async () => {
      const key = await newRoutine();
      expect(await children().remove(key.accountId, key.childId)).toBe(true);
      expect(await count(key.accountId)).toBe(0);
    });

    it('deletes the versions with the account and counts them', async () => {
      const key = await newRoutine();
      await store().append(key, 1, doc(key.routineId, key.childId, 'Uit bed'));
      const deleted = await deleteAccount(pool, key.accountId, NO_ACCOUNT_FILES);
      expect(deleted.routineVersions).toBe(2);
      expect(await count(key.accountId)).toBe(0);
    });

    it('exports every version without internal IDs', async () => {
      const key = await newRoutine();
      await store().append(key, 1, doc(key.routineId, key.childId, 'Uit bed'));
      const data = await exportAccountAuthData(database(), key.accountId);
      const versions = data?.children[0]?.routines[0]?.versions ?? [];
      expect(versions.map((v) => v.version)).toEqual([1, 2]);
      expect(versions[1]?.routine).toMatchObject({ title: 'Ochtend' });
      expect(JSON.stringify(data)).not.toContain(key.childId);
      expect(JSON.stringify(data)).not.toContain(key.routineId);
    });

    // S-29: list, history, one version, delete and named snapshots.
    const names = async (accountId: string) =>
      (
        await pool.query(`SELECT count(*)::int AS n FROM routine_snapshots WHERE account_id = $1`, [
          accountId,
        ])
      ).rows[0].n as number;

    it('lists the child routines with the latest version, count and names', async () => {
      const key = await newRoutine();
      await store().append(key, 1, doc(key.routineId, key.childId, 'Uit bed'));
      await store().setName(key, 2, 'vakantie');
      await store().setName(key, 1, 'schooldagen');
      const second = randomUUID();
      await store().create({ ...key, routineId: second }, doc(second, key.childId, 'Eten'));
      const list = await store().list({ accountId: key.accountId, childId: key.childId });
      expect(list.map((r) => r.routineId)).toEqual([second, key.routineId]);
      expect(list[1]).toMatchObject({
        version: 2,
        versionCount: 2,
        names: ['schooldagen', 'vakantie'],
        document: doc(key.routineId, key.childId, 'Uit bed'),
      });
      expect(list[1]?.createdAt.getTime()).toBeLessThanOrEqual(list[1]?.updatedAt.getTime() ?? 0);
      expect(await store().list({ accountId: await newUser(), childId: key.childId })).toEqual([]);
    });

    it('answers the history newest first with names, and one version', async () => {
      const key = await newRoutine();
      await store().append(key, 1, doc(key.routineId, key.childId, 'Uit bed'));
      await store().setName(key, 1, 'schooldagen');
      const history = await store().history(key);
      expect(history?.map((v) => [v.version, v.name])).toEqual([
        [2, null],
        [1, 'schooldagen'],
      ]);
      expect(await store().version(key, 1)).toEqual({
        version: 1,
        document: doc(key.routineId, key.childId, 'Opstaan'),
      });
      expect(await store().version(key, 3)).toBeNull();
      const stranger = { ...key, accountId: await newUser() };
      expect(await store().history(stranger)).toBeNull();
      expect(await store().version(stranger, 1)).toBeNull();
    });

    it('keeps one name per version, unique per routine, only for the own parent', async () => {
      const key = await newRoutine();
      await store().append(key, 1, doc(key.routineId, key.childId, 'Uit bed'));
      expect(await store().setName(key, 1, 'schooldagen')).toBe('ok');
      expect(await store().setName(key, 1, 'vakantie')).toBe('ok');
      expect(await store().setName(key, 2, 'vakantie')).toBe('name-taken');
      expect(await store().setName(key, 1, 'vakantie')).toBe('ok');
      expect(await store().setName(key, 5, 'x')).toBe('not-found');
      const stranger = { ...key, accountId: await newUser() };
      expect(await store().setName(stranger, 1, 'x')).toBe('not-found');
      expect(await store().clearName(stranger, 1)).toBe(false);
      expect(await store().clearName(key, 1)).toBe(true);
      expect(await store().clearName(key, 1)).toBe(false);
    });

    it('refuses a name over 80 code points in the table', async () => {
      const key = await newRoutine();
      await expect(store().setName(key, 1, 'é'.repeat(81))).rejects.toMatchObject({
        code: '23514',
      });
      expect(await store().setName(key, 1, 'é'.repeat(80))).toBe('ok');
    });

    it('deletes a routine with its versions and names, only for the own parent', async () => {
      const key = await newRoutine();
      await store().setName(key, 1, 'schooldagen');
      expect(await store().remove({ ...key, accountId: await newUser() })).toBe(false);
      expect(await store().remove(key)).toBe(true);
      expect(await count(key.accountId)).toBe(0);
      expect(await names(key.accountId)).toBe(0);
    });

    it('tells whether a routine exists, only for the own parent and child', async () => {
      const key = await newRoutine();
      expect(await store().exists(key)).toBe(true);
      expect(await store().exists({ ...key, accountId: await newUser() })).toBe(false);
      expect(await store().exists({ ...key, routineId: randomUUID() })).toBe(false);
      expect(await store().exists({ ...key, routineId: 'not-a-uuid' })).toBe(false);
      await store().remove(key);
      expect(await store().exists(key)).toBe(false);
    });

    it('deletes the names with the child and with the account', async () => {
      const key = await newRoutine();
      await store().setName(key, 1, 'schooldagen');
      await children().remove(key.accountId, key.childId);
      expect(await names(key.accountId)).toBe(0);
      const other = await newRoutine();
      await store().setName(other, 1, 'vakantie');
      expect((await deleteAccount(pool, other.accountId, NO_ACCOUNT_FILES)).routineSnapshots).toBe(
        1,
      );
      expect(await names(other.accountId)).toBe(0);
    });

    it('exports the name with its version', async () => {
      const key = await newRoutine();
      await store().setName(key, 1, 'schooldagen');
      const data = await exportAccountAuthData(database(), key.accountId);
      expect(data?.children[0]?.routines[0]?.versions[0]?.name).toBe('schooldagen');
    });
  });
} else {
  describe.skip('routine_versions table (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
