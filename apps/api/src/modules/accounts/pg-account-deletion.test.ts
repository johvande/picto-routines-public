// Account deletion against PostgreSQL and the dev S3 private bucket (S-33, PRV-05): after
// deleteAccount nothing of the account remains under its bucket keys or in the columns checked
// here: every column with a foreign key to auth_user or child_profiles, found through
// information_schema (so a later table with such a key is covered), plus auth_user,
// child_profiles and auth_verification directly. Not found: a table that holds the account or
// a child ID without such a foreign key, values in other JSON or text columns, and in-process
// stores and caches (open questions S33-5, S33-11). The export of the same
// account is read back too. Runs when PICTO_DATABASE_URL is set (pnpm test:db); with
// PICTO_S3_* the real private bucket is used, else a memory bucket. The schema is dropped by
// the global teardown (vitest.db-teardown.ts).
import { randomBytes } from 'node:crypto';
import { ListObjectVersionsCommand, S3Client } from '@aws-sdk/client-s3';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../config.js';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import {
  AUTH_TABLES,
  DevMailbox,
  createAccounts,
  createS3PhotoStore,
  memoryPhotoFiles,
  pdfObjectKey,
  photoObjectKey,
  type Accounts,
  type PhotoFileStore,
} from './index.js';
import { seedAccountData, type SeededAccount } from './test-support/account-seed.js';
import { collect, readZip } from './test-support/zip-reader.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];
const { s3 } = loadConfig(process.env);
const TEST_ONLY_AUTH_SECRET = 'test-only-auth-secret-not-for-any-real-deployment';
const T = AUTH_TABLES;

if (databaseUrl) {
  describe('account deletion leaves nothing (database and bucket)', () => {
    const schema = `account_deletion_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;
    let accounts: Accounts;
    let files: PhotoFileStore;
    let client: S3Client | undefined;
    const mailbox = new DevMailbox({ log: () => undefined });
    const memory = memoryPhotoFiles();

    beforeAll(async () => {
      // `public` for the pgvector type the symbols migrations use.
      pool = new pg.Pool({
        connectionString: databaseUrl,
        options: `-c search_path=${schema},public`,
        max: 4,
      });
      await pool.query(`CREATE SCHEMA ${schema}`);
      const c = await pool.connect();
      try {
        // Every module's tables, so a foreign key from any module to the account is seen.
        await runMigrations(c, moduleMigrationSources());
      } finally {
        c.release();
      }
      client = s3
        ? new S3Client({
            endpoint: s3.endpoint,
            region: s3.region,
            forcePathStyle: true,
            credentials: { accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey },
          })
        : undefined;
      files = s3 && client ? createS3PhotoStore(s3, client) : memory;
      accounts = createAccounts({
        database: { kind: 'postgres', pool },
        secret: TEST_ONLY_AUTH_SECRET,
        publicUrl: 'http://localhost:5173',
        emailSender: mailbox,
        log: () => undefined,
        photoFiles: files,
      });
    });

    afterAll(async () => {
      client?.destroy();
      await pool.end();
    });

    /** A user with a session, a passkey, a provider account, a pending link and a challenge. */
    const newParent = async (): Promise<{ id: string; email: string }> => {
      const id = `u-${randomBytes(6).toString('hex')}`;
      const email = `${id}@example.org`;
      const later = new Date(Date.now() + 60_000);
      await pool.query(
        `INSERT INTO ${T.user} (id, name, email, "emailVerified", locale) VALUES ($1, '', $2, true, 'nl-BE')`,
        [id, email],
      );
      await pool.query(
        `INSERT INTO ${T.session} (id, "expiresAt", token, "updatedAt", "userId") VALUES ($1, $2, $3, now(), $4)`,
        [`s-${id}`, later, `t-${id}`, id],
      );
      await pool.query(
        `INSERT INTO ${T.passkey} (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp")
         VALUES ($1, 'pk', $2, $3, 0, 'singleDevice', false)`,
        [`p-${id}`, id, `cred-${id}`],
      );
      await pool.query(
        `INSERT INTO ${T.account} (id, "accountId", "providerId", "userId", "updatedAt") VALUES ($1, $2, 'magic-link', $2, now())`,
        [`a-${id}`, id],
      );
      await pool.query(
        `INSERT INTO ${T.verification} (id, identifier, value, "expiresAt") VALUES ($1, $2, $3, $4), ($5, $6, $7, $4)`,
        [
          `v1-${id}`,
          `link-${id}`,
          JSON.stringify({ type: 'magic-link', email }),
          later,
          `v2-${id}`,
          `challenge-${id}`,
          JSON.stringify({ expectedChallenge: 'c', userData: { id } }),
        ],
      );
      return { id, email };
    };

    /** Foreign key columns that point at auth_user or child_profiles, from the catalog. */
    const accountColumns = async (): Promise<{ table: string; column: string }[]> => {
      const { rows } = await pool.query(
        `SELECT DISTINCT kcu.table_name AS "table", kcu.column_name AS "column"
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu
           ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
         JOIN information_schema.constraint_column_usage ccu
           ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
         WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = $1
           AND ccu.table_name IN ('auth_user', 'child_profiles')
         ORDER BY 1, 2`,
        [schema],
      );
      return rows as { table: string; column: string }[];
    };

    /** Rows anywhere that name the account, its children or its address. */
    const leftovers = async (parent: { id: string; email: string }, seeded: SeededAccount) => {
      const ids = [parent.id, ...seeded.childIds];
      const found: string[] = [];
      for (const { table, column } of await accountColumns()) {
        const { rows } = await pool.query(
          `SELECT count(*)::int AS n FROM "${table}" WHERE "${column}"::text = ANY($1)`,
          [ids],
        );
        if ((rows[0] as { n: number }).n > 0) found.push(`${table}.${column}`);
      }
      const direct = await pool.query(
        `SELECT
           (SELECT count(*)::int FROM ${T.user} WHERE id = $1) AS users,
           (SELECT count(*)::int FROM child_profiles WHERE id = ANY($2)) AS children,
           (SELECT count(*)::int FROM ${T.verification}
              WHERE value LIKE '%' || $1 || '%' OR lower(value) LIKE '%' || lower($3) || '%') AS verifications`,
        [parent.id, seeded.childIds, parent.email],
      );
      for (const [name, n] of Object.entries(direct.rows[0] as Record<string, number>)) {
        if (n > 0) found.push(name);
      }
      return found;
    };

    /** Every object version left under the account's photo and PDF keys. */
    const bucketLeftovers = async (seeded: SeededAccount): Promise<string[]> => {
      const keys = [photoObjectKey(seeded.photoId), pdfObjectKey(seeded.pdfId)];
      if (!s3 || !client) return keys.filter((k) => memory.objects.has(k));
      const left: string[] = [];
      for (const key of keys) {
        const out = await client.send(
          new ListObjectVersionsCommand({ Bucket: s3.buckets.private, Prefix: key }),
        );
        const versions = [...(out.Versions ?? []), ...(out.DeleteMarkers ?? [])];
        if (versions.some((v) => v.Key === key)) left.push(key);
      }
      return left;
    };

    it('finds the account tables through the catalog', async () => {
      const tables = new Set((await accountColumns()).map((c) => c.table));
      for (const table of [
        T.session,
        T.passkey,
        T.account,
        'child_profiles',
        'child_consents',
        'child_symbol_choices',
        'account_symbol_defaults',
        'account_opt_ins',
        'routine_versions',
        'routine_snapshots',
        'child_photos',
        'routine_pdfs',
      ]) {
        expect(tables, table).toContain(table);
      }
    });

    it('exports the account as a ZIP with every routine version, the photo and the PDF', async () => {
      const parent = await newParent();
      const services = { photos: accounts.photos!, pdfs: accounts.pdfs! };
      const seeded = await seedAccountData({ kind: 'postgres', pool }, parent.id, services);
      const archive = await accounts.dataRights.exportArchive(parent.id);
      if (archive === null || archive === 'too-large') throw new Error('no archive');
      expect(readZip(await collect(archive)).map((e) => e.name)).toEqual([
        'account.json',
        `routines/${seeded.routineId}/version-1.json`,
        `routines/${seeded.routineId}/version-2.json`,
        `photos/${seeded.photoId}.png`,
        `pdfs/${seeded.pdfId}.pdf`,
      ]);
      await accounts.dataRights.deleteAccount({ ...parent, locale: 'nl-BE' });
    });

    it('deletes every row and bucket object of the account and keeps the other parent', async () => {
      const services = { photos: accounts.photos!, pdfs: accounts.pdfs! };
      const database = { kind: 'postgres' as const, pool };
      const parent = await newParent();
      const other = await newParent();
      const seeded = await seedAccountData(database, parent.id, services);
      const kept = await seedAccountData(database, other.id, services);
      expect((await leftovers(parent, seeded)).length).toBeGreaterThan(10);
      expect(await bucketLeftovers(seeded)).toHaveLength(2);

      const purged: string[] = [];
      accounts.dataRights.onAccountDeleted((id) => purged.push(id));
      mailbox.clear();
      const result = await accounts.dataRights.deleteAccount({ ...parent, locale: 'nl-BE' });

      expect(result).toEqual({ confirmationSent: true });
      expect(await leftovers(parent, seeded)).toEqual([]);
      expect(await bucketLeftovers(seeded)).toEqual([]);
      expect(purged).toEqual([parent.id]);
      expect(mailbox.accountDeletedNotices()).toEqual([{ to: parent.email, locale: 'nl-BE' }]);
      // The other parent keeps every row and both files.
      expect((await leftovers(other, kept)).length).toBeGreaterThan(10);
      expect(await bucketLeftovers(kept)).toHaveLength(2);
      await accounts.dataRights.deleteAccount({ ...other, locale: 'nl-BE' });
      expect(await bucketLeftovers(kept)).toEqual([]);
    });
  });
} else {
  describe.skip('account deletion leaves nothing: PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
