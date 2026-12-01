// Stored PDF records against PostgreSQL (S-25, BE-05, PRV-05): only for the parent's own
// child, one per routine version, no text column, deleted with the child and the account, and
// part of the export without the internal child ID. Runs when PICTO_DATABASE_URL is set
// (pnpm test:db, CI); skipped otherwise. The schema is dropped by the global teardown.
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import {
  AUTH_TABLES,
  ChildNotFoundError,
  ROUTINE_PDFS_TABLE,
  childProfileStore,
  deleteAccount,
  exportAccountAuthData,
  routinePdfStore,
  routineVersionStore,
  type NewRoutinePdf,
} from './index.js';
import { NO_ACCOUNT_FILES } from './test-support/no-files.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];

const pdf = (overrides: Partial<NewRoutinePdf> = {}): NewRoutinePdf => ({
  id: randomUUID(),
  routineId: randomUUID(),
  routineVersion: 1,
  pageCount: 2,
  byteSize: 4096,
  objectVersion: 'v1',
  ...overrides,
});

if (databaseUrl) {
  describe('routine_pdfs table (database)', () => {
    const schema = `routine_pdfs_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;
    const database = () => ({ kind: 'postgres' as const, pool });
    const children = () => childProfileStore(database());
    const store = () => routinePdfStore(database());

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

    const newChild = async () => {
      const accountId = `u-${randomBytes(6).toString('hex')}`;
      await pool.query(
        `INSERT INTO ${AUTH_TABLES.user} (id, name, email, "emailVerified") VALUES ($1, '', $2, true)`,
        [accountId, `${accountId}@example.org`],
      );
      const childId = (await children().create(accountId, { nickname: 'Lukas', ageBand: null })).id;
      return { accountId, childId };
    };

    const count = async (accountId: string) =>
      (
        await pool.query(
          `SELECT count(*)::int AS n FROM ${ROUTINE_PDFS_TABLE} WHERE account_id = $1`,
          [accountId],
        )
      ).rows[0].n as number;

    it('has no text column for titles, labels or file names', async () => {
      const { rows } = await pool.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = $2 ORDER BY column_name`,
        [schema, ROUTINE_PDFS_TABLE],
      );
      expect(rows.map((r: { column_name: string }) => r.column_name)).toEqual([
        'account_id',
        'byte_size',
        'child_id',
        'created_at',
        'id',
        'object_version',
        'page_count',
        'routine_id',
        'routine_version',
        'workspace_id',
      ]);
    });

    it('stores for the own child only and keeps one PDF per routine version', async () => {
      const a = await newChild();
      const b = await newChild();
      const record = pdf();
      const stored = await store().insert(a, record);
      expect(stored).toMatchObject({ ...record, childId: a.childId });
      const again = await store().insert(a, { ...pdf(), routineId: record.routineId });
      expect(again.id).toBe(record.id);
      expect(await count(a.accountId)).toBe(1);
      expect(await store().find(a, record.routineId, 1)).toEqual(stored);
      await expect(store().insert({ ...a, accountId: b.accountId }, pdf())).rejects.toBeInstanceOf(
        ChildNotFoundError,
      );
      expect(await store().get(b, record.id)).toBeNull();
    });

    it('refuses a byte size over the ceiling', async () => {
      const a = await newChild();
      await expect(store().insert(a, pdf({ byteSize: 20 * 1024 * 1024 + 1 }))).rejects.toThrow();
    });

    it('goes with the child, and is in the export without the child ID', async () => {
      const a = await newChild();
      const record = await store().insert(a, pdf());
      await routineVersionStore(database()).create(
        { ...a, routineId: record.routineId },
        { title: 'Ochtend' },
      );
      const data = await exportAccountAuthData(database(), a.accountId);
      expect(data?.children[0]?.pdfs.map((p) => p.pdfId)).toEqual([record.id]);
      // The exported routine version names the PDF it prints, without the routine ID.
      expect(data?.children[0]?.routines[0]?.versions[0]?.pdfId).toBe(record.id);
      expect(JSON.stringify(data)).not.toContain(record.routineId);
      expect(JSON.stringify(data)).not.toContain(a.childId);
      await children().remove(a.accountId, a.childId);
      expect(await count(a.accountId)).toBe(0);
    });

    it('goes with the account, files first', async () => {
      const a = await newChild();
      const record = await store().insert(a, pdf());
      const order: string[] = [];
      const deleted = await deleteAccount(pool, a.accountId, {
        ...NO_ACCOUNT_FILES,
        pdfFiles: {
          deleteAccountFiles: async () => void order.push('files'),
          deleteFiles: async (listed) => void order.push(...listed.map((f) => `record ${f.id}`)),
        },
      });
      // Before the transaction, and the records listed in it once its rows are gone (S-33).
      expect(order).toEqual(['files', `record ${record.id}`]);
      expect(deleted.pdfs).toBe(1);
      expect(await count(a.accountId)).toBe(0);
    });
  });
} else {
  describe.skip('routine_pdfs table (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
