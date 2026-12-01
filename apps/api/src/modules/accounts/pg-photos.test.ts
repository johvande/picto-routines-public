// Photo records against PostgreSQL (S-26, BE-05, PRV-05): only for the parent's own child,
// no free text, deleted with the child and the account, and part of the export without the
// internal child ID. Runs when PICTO_DATABASE_URL is set (pnpm test:db, CI); skipped otherwise.
// The schema is dropped by the global teardown (vitest.db-teardown.ts), not here (S10-7).
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import {
  AUTH_TABLES,
  ChildNotFoundError,
  PHOTOS_TABLE,
  childProfileStore,
  deleteAccount,
  exportAccountAuthData,
  photoMetadataStore,
  type NewPhotoRecord,
} from './index.js';
import { NO_ACCOUNT_FILES } from './test-support/no-files.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];

const photo = (overrides: Partial<NewPhotoRecord> = {}): NewPhotoRecord => ({
  id: randomUUID(),
  contentType: 'image/jpeg',
  width: 1024,
  height: 768,
  byteSize: 2048,
  objectVersion: 'v1',
  ...overrides,
});

if (databaseUrl) {
  describe('child_photos table (database)', () => {
    const schema = `child_photos_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;
    const database = () => ({ kind: 'postgres' as const, pool });
    const children = () => childProfileStore(database());
    const store = () => photoMetadataStore(database());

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
        await pool.query(`SELECT count(*)::int AS n FROM ${PHOTOS_TABLE} WHERE account_id = $1`, [
          accountId,
        ])
      ).rows[0].n as number;

    it('has the columns of the design and no text column for names or captions', async () => {
      const { rows } = await pool.query(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns
         WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
        [schema, PHOTOS_TABLE],
      );
      expect(rows.map((r) => [r.column_name, r.data_type, r.is_nullable])).toEqual([
        ['id', 'uuid', 'NO'],
        ['child_id', 'uuid', 'NO'],
        ['account_id', 'text', 'NO'],
        ['workspace_id', 'uuid', 'YES'],
        ['content_type', 'text', 'NO'],
        ['width_px', 'integer', 'NO'],
        ['height_px', 'integer', 'NO'],
        ['byte_size', 'integer', 'NO'],
        ['object_version', 'text', 'YES'],
        ['created_at', 'timestamp with time zone', 'NO'],
      ]);
    });

    it('stores, lists, reads and removes a photo of the parent own child', async () => {
      const key = await newChild();
      const record = photo();
      const stored = await store().insert(key, record);
      expect(stored).toMatchObject({ ...record, ...key });
      expect(await store().get(key, record.id)).toEqual(stored);
      expect(await store().byId(record.id)).toEqual(stored);
      expect(await store().list(key)).toEqual([stored]);
      expect(await store().count(key)).toBe(1);
      expect(await store().remove(key, record.id)).toBe(true);
      expect(await store().byId(record.id)).toBeNull();
    });

    it('refuses another parent child and hides photos from other parents', async () => {
      const a = await newChild();
      const b = await newChild();
      await expect(
        store().insert({ ...a, accountId: b.accountId }, photo()),
      ).rejects.toBeInstanceOf(ChildNotFoundError);
      const record = photo();
      await store().insert(a, record);
      expect(await store().get({ ...a, accountId: b.accountId }, record.id)).toBeNull();
      expect(await store().remove(b, record.id)).toBe(false);
    });

    it('refuses other media types, sizes and version IDs with spaces (fail closed)', async () => {
      const key = await newChild();
      const insert = (values: unknown[]) =>
        pool.query(
          `INSERT INTO ${PHOTOS_TABLE} (id, child_id, account_id, content_type, width_px,
             height_px, byte_size, object_version) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          values,
        );
      const base = [key.childId, key.accountId];
      await expect(
        insert([randomUUID(), ...base, 'image/gif', 100, 100, 10, null]),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        insert([randomUUID(), ...base, 'image/png', 8, 100, 10, null]),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        insert([randomUUID(), ...base, 'image/png', 100, 100, 10, 'our bike.jpg']),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('deletes the photos with the child', async () => {
      const key = await newChild();
      await store().insert(key, photo());
      expect(await children().remove(key.accountId, key.childId)).toBe(true);
      expect(await count(key.accountId)).toBe(0);
    });

    it('deletes the photos with the account, files first, and counts them', async () => {
      const key = await newChild();
      const record = await store().insert(key, photo());
      const files: string[] = [];
      const deleted = await deleteAccount(pool, key.accountId, {
        ...NO_ACCOUNT_FILES,
        photoFiles: {
          deleteAccountFiles: async (id) => void files.push(`account ${id}`),
          deleteFiles: async (listed) => void files.push(...listed.map((f) => `record ${f.id}`)),
        },
      });
      // Before the transaction, and the records listed in it once its rows are gone (S-33).
      expect(files).toEqual([`account ${key.accountId}`, `record ${record.id}`]);
      expect(deleted.photos).toBe(1);
      expect(await count(key.accountId)).toBe(0);
    });

    it('exports the photos without the internal child ID or the object version', async () => {
      const key = await newChild();
      const record = photo({ objectVersion: 'version-xyz' });
      await store().insert(key, record);
      const data = await exportAccountAuthData(database(), key.accountId);
      expect(data?.children[0]?.photos).toEqual([
        expect.objectContaining({ photoId: record.id, width: 1024, height: 768 }),
      ]);
      expect(JSON.stringify(data)).not.toContain(key.childId);
      expect(JSON.stringify(data)).not.toContain('version-xyz');
    });
  });
} else {
  describe.skip('child_photos table (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
