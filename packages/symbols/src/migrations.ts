import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** SQL migrations owned by the symbols module, applied by the API's runner (`pnpm db:migrate`). */
export const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');

export const MIGRATION_FILE = /^\d{4}_[a-z0-9_]+\.sql$/;

export interface SqlMigration {
  name: string;
  sql: string;
  sha256: string;
}

export async function readMigrations(dir = MIGRATIONS_DIR): Promise<SqlMigration[]> {
  const names = (await readdir(dir)).filter((n) => MIGRATION_FILE.test(n)).sort();
  return Promise.all(
    names.map(async (name) => {
      const sql = await readFile(join(dir, name), 'utf8');
      return { name, sql, sha256: createHash('sha256').update(sql).digest('hex') };
    }),
  );
}
