// Plain SQL migrations, owned by the module packages and applied here (S-05). Each file
// runs once in its own transaction and is recorded with its SHA-256 in
// schema_migrations; an applied file that changed is refused (write a new migration).
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface MigrationSource {
  module: string;
  dir: string;
}

export interface MigrationFile {
  name: string;
  sql: string;
  sha256: string;
}

/** The part of `pg.Client` the runner uses. */
export interface MigrationClient {
  query<R extends object = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: R[] }>;
}

export class MigrationChecksumError extends Error {
  override name = 'MigrationChecksumError';
  constructor(id: string) {
    super(`Migration ${id} was changed after it was applied. Add a new migration instead.`);
  }
}

const MIGRATION_FILE = /^\d{4}_[a-z0-9_]+\.sql$/;
// Arbitrary constant: serialises concurrent runners on one database.
const LOCK_KEY = 5_050_001;

const require = createRequire(import.meta.url);
const apiPackageRoot = fileURLToPath(new URL('../../', import.meta.url));

/** Migration folders of the modules that own tables, in apply order. */
export function moduleMigrationSources(): MigrationSource[] {
  const packageDir = (name: string) => dirname(require.resolve(`${name}/package.json`));
  return [
    { module: 'symbols', dir: join(packageDir('@picto/symbols'), 'migrations') },
    // The accounts module lives in this package. src/db and dist/db are both two levels
    // below the package root, and the SQL files stay in src (tsc does not copy them).
    {
      module: 'accounts',
      dir: join(apiPackageRoot, 'src', 'modules', 'accounts', 'migrations'),
    },
    // After accounts: the quota rows reference auth_user (SEC-4).
    {
      module: 'entitlements',
      dir: join(apiPackageRoot, 'src', 'modules', 'entitlements', 'migrations'),
    },
  ];
}

export async function readMigrationFiles(dir: string): Promise<MigrationFile[]> {
  const names = (await readdir(dir)).filter((n) => MIGRATION_FILE.test(n)).sort();
  return Promise.all(
    names.map(async (name) => {
      const sql = await readFile(join(dir, name), 'utf8');
      return { name, sql, sha256: createHash('sha256').update(sql).digest('hex') };
    }),
  );
}

export async function runMigrations(
  client: MigrationClient,
  sources: MigrationSource[],
): Promise<{ applied: string[]; skipped: string[] }> {
  const applied: string[] = [];
  const skipped: string[] = [];
  await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      module     text NOT NULL,
      name       text NOT NULL,
      sha256     text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (module, name)
    )`);
    for (const source of sources) {
      const { rows } = await client.query<{ name: string; sha256: string }>(
        'SELECT name, sha256 FROM schema_migrations WHERE module = $1',
        [source.module],
      );
      const done = new Map(rows.map((r) => [r.name, r.sha256]));
      for (const file of await readMigrationFiles(source.dir)) {
        const id = `${source.module}/${file.name}`;
        const recorded = done.get(file.name);
        if (recorded !== undefined) {
          if (recorded !== file.sha256) throw new MigrationChecksumError(id);
          skipped.push(id);
          continue;
        }
        await client.query('BEGIN');
        try {
          await client.query(file.sql);
          await client.query(
            'INSERT INTO schema_migrations (module, name, sha256) VALUES ($1, $2, $3)',
            [source.module, file.name, file.sha256],
          );
          await client.query('COMMIT');
        } catch (error) {
          // Keep the migration's own error even if the rollback fails too.
          await client.query('ROLLBACK').catch(() => undefined);
          throw error;
        }
        applied.push(id);
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
  }
  return { applied, skipped };
}
