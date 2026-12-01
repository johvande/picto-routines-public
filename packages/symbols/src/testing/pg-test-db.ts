import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { readMigrations } from '../migrations.js';

/**
 * Throwaway schema in the dev database for one test file. Applies this module's
 * migrations into it and drops it afterwards, so tests never touch real data.
 */
export async function createTestSchema(databaseUrl: string) {
  const schema = `symbols_test_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: databaseUrl });
  await admin.connect();
  // In public, so the migration's CREATE EXTENSION is a no-op and the extension never lands
  // in (and is dropped with) a throwaway schema.
  await admin.query('CREATE EXTENSION IF NOT EXISTS vector SCHEMA public');
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.end();

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    options: `-c search_path=${schema},public`,
    max: 4,
  });
  for (const migration of await readMigrations()) await pool.query(migration.sql);

  return {
    schema,
    pool,
    async drop() {
      await pool.end();
      const client = new pg.Client({ connectionString: databaseUrl });
      await client.connect();
      await client.query(`DROP SCHEMA ${schema} CASCADE`);
      await client.end();
    },
  };
}
