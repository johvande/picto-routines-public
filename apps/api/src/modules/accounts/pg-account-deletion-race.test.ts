// Account deletion while a photo and a PDF upload are under way (S-33 review): the delete's
// transaction locks the user row, both uploads' inserts wait on that lock, each holding a
// connection of a small pool. The delete must not need another pool connection then, or the
// pool deadlocks. Afterwards no row and no bucket object of the account remains, the uploads'
// files included. Runs when PICTO_DATABASE_URL is set (pnpm test:db); with PICTO_S3_* the real
// private bucket is used, else a memory bucket. The schema is dropped by the global teardown.
import { randomBytes } from 'node:crypto';
import { ListObjectVersionsCommand, S3Client } from '@aws-sdk/client-s3';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../config.js';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import { childProfileStore } from './children.js';
import { createDataRights } from './data-rights.js';
import { createRoutinePdfService, pdfObjectKey } from './pdf-service.js';
import { createPdfUrlSigner } from './pdf-urls.js';
import { memoryPhotoFiles, photoObjectKey, type PhotoFileStore } from './photo-files.js';
import { createPhotoService } from './photo-service.js';
import { createPhotoUrlSigner } from './photo-urls.js';
import { photoMetadataStore } from './photos.js';
import type { SqlPool } from './repository.js';
import { routinePdfStore } from './routine-pdfs.js';
import { createS3PhotoStore } from './s3-photo-store.js';
import { AUTH_TABLES } from './settings.js';
import { SEED_PDF, seedAccountData } from './test-support/account-seed.js';
import { testPng } from './test-support/photos.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];
const { s3 } = loadConfig(process.env);
const SECRET = 'test-only-auth-secret-not-for-any-real-deployment';
const T = AUTH_TABLES;
/** Bounds the test: a deadlocked pool fails it instead of hanging the run. */
const DEADLINE_MS = 15_000;

const until = async (check: () => Promise<boolean>): Promise<void> => {
  while (!(await check())) await new Promise((r) => setTimeout(r, 20));
};

if (databaseUrl) {
  describe('account deletion during uploads (small pool, real lock)', () => {
    const schema = `account_race_test_${randomBytes(6).toString('hex')}`;
    const appName = `picto_race_${randomBytes(4).toString('hex')}`;
    let admin: pg.Pool;
    /** The pool under test: the delete's transaction plus the two waiting uploads fill it. */
    let small: pg.Pool;
    let client: S3Client | undefined;
    let timedOut = false;
    const memory = memoryPhotoFiles();

    beforeAll(async () => {
      const options = `-c search_path=${schema},public`;
      admin = new pg.Pool({ connectionString: databaseUrl, options, max: 2 });
      small = new pg.Pool({
        connectionString: databaseUrl,
        options,
        max: 3,
        application_name: appName,
      });
      await admin.query(`CREATE SCHEMA ${schema}`);
      const c = await admin.connect();
      try {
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
    });

    afterAll(async () => {
      if (timedOut) {
        // A deadlocked run leaves connections checked out; end them so the pool can close.
        small.on('error', () => undefined);
        await admin.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1`,
          [appName],
        );
      }
      client?.destroy();
      // A deadlocked run can leave a request queued on the pool; do not wait for it forever.
      await Promise.race([small.end(), new Promise((r) => setTimeout(r, 2_000))]);
      await admin.end();
    });

    /** Objects (any version or delete marker) left under these keys. */
    const bucketLeftovers = async (keys: string[]): Promise<string[]> => {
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

    it('finishes without a pool deadlock and leaves no row and no file of the uploads', async () => {
      const base = s3 && client ? createS3PhotoStore(s3, client) : memory;
      // Uploads put their file, then wait at `gate` before inserting their record.
      let armed = false;
      const uploadKeys: string[] = [];
      let openGate = () => {};
      const gate = new Promise<void>((resolve) => (openGate = resolve));
      const files: PhotoFileStore = {
        ...base,
        put: async (key, bytes, contentType) => {
          const out = await base.put(key, bytes, contentType);
          if (armed) {
            uploadKeys.push(key);
            await gate;
          }
          return out;
        },
      };
      // Right after the delete locks the user row: let both uploads insert, and continue only
      // once both inserts wait on that lock, each holding a connection of the small pool.
      let lockTaken = false;
      const waitingOnLock = async () => {
        const { rows } = await admin.query(
          `SELECT count(*)::int AS n FROM pg_stat_activity
           WHERE application_name = $1 AND wait_event_type = 'Lock'`,
          [appName],
        );
        return (rows[0] as { n: number }).n >= 2;
      };
      const listening = new WeakSet<pg.PoolClient>();
      const pool: SqlPool = {
        async connect() {
          const c = await small.connect();
          // afterAll ends a deadlocked run's connections; that error is expected then.
          if (!listening.has(c)) c.on('error', () => undefined);
          listening.add(c);
          return {
            async query(text: string, values?: unknown[]) {
              const result = await c.query(text, values);
              if (armed && !lockTaken && text.includes(T.user) && text.includes('FOR UPDATE')) {
                lockTaken = true;
                openGate();
                await until(waitingOnLock);
              }
              return result;
            },
            release: (destroy?: boolean) => c.release(destroy),
          };
        },
      };
      const database = { kind: 'postgres' as const, pool };
      const children = childProfileStore(database);
      const logged: string[] = [];
      const log = (line: string) => void logged.push(line);
      const pdfs = createRoutinePdfService({
        children,
        metadata: routinePdfStore(database),
        files,
        signer: createPdfUrlSigner(SECRET),
        log,
      });
      const photos = createPhotoService({
        children,
        metadata: photoMetadataStore(database),
        files,
        signer: createPhotoUrlSigner(SECRET),
        pdfs,
        log,
      });
      const rights = createDataRights({
        database,
        photos,
        pdfs,
        emailSender: { sendAccountDeleted: async () => undefined },
        log,
      });

      const id = `u-${randomBytes(6).toString('hex')}`;
      await admin.query(
        `INSERT INTO ${T.user} (id, name, email, "emailVerified", locale) VALUES ($1, '', $2, true, 'nl-BE')`,
        [id, `${id}@example.org`],
      );
      const seeded = await seedAccountData(database, id, { photos, pdfs });
      const key = { accountId: id, childId: seeded.childIds[0]! };

      armed = true;
      const photoUpload = photos.upload(key, testPng(), 'image/png');
      const pdfUpload = pdfs.save(key, {
        routineId: seeded.routineId,
        version: 1,
        pdf: SEED_PDF,
        pageCount: 1,
      });
      await until(async () => uploadKeys.length === 2);
      const deletion = rights.deleteAccount({ id, email: `${id}@example.org`, locale: 'nl-BE' });

      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise<'timed out'>((resolve) => {
        timer = setTimeout(() => resolve('timed out'), DEADLINE_MS);
      });
      const settled = await Promise.race([
        Promise.allSettled([deletion, photoUpload, pdfUpload]),
        deadline,
      ]);
      clearTimeout(timer);
      timedOut = settled === 'timed out';
      expect(settled).not.toBe('timed out');
      if (settled === 'timed out') return;
      const [deleted, photo, pdf] = settled;
      expect(deleted.status).toBe('fulfilled');
      // The uploads' inserts fail on the deleted user; each upload deletes its own file.
      expect(photo.status).toBe('rejected');
      expect(pdf.status).toBe('rejected');

      const { rows } = await admin.query(
        `SELECT
           (SELECT count(*)::int FROM ${T.user} WHERE id = $1) AS users,
           (SELECT count(*)::int FROM child_photos WHERE account_id = $1) AS photos,
           (SELECT count(*)::int FROM routine_pdfs WHERE account_id = $1) AS pdfs`,
        [id],
      );
      expect(rows[0]).toEqual({ users: 0, photos: 0, pdfs: 0 });
      expect(uploadKeys).toHaveLength(2);
      const keys = [...uploadKeys, photoObjectKey(seeded.photoId), pdfObjectKey(seeded.pdfId)];
      expect(await bucketLeftovers(keys)).toEqual([]);
      // Every file delete succeeded: nothing was left to the log.
      expect(logged).toEqual([]);
    }, 30_000);
  });
} else {
  describe.skip('account deletion during uploads: PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
