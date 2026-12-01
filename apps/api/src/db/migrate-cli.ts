// `pnpm db:migrate`: applies module migrations to PICTO_DATABASE_URL. Prints migration
// IDs only, never the connection string.
import pg from 'pg';
import { moduleMigrationSources, runMigrations } from './migrate.js';

const databaseUrl = process.env['PICTO_DATABASE_URL']?.trim();
if (!databaseUrl) {
  console.error(
    'db:migrate: PICTO_DATABASE_URL is not set (run pnpm dev once to create infra/compose/.env)',
  );
  process.exit(1);
}

const client = new pg.Client({ connectionString: databaseUrl });
try {
  await client.connect();
  const { applied, skipped } = await runMigrations(client, moduleMigrationSources());
  for (const id of applied) console.log(`db:migrate: applied ${id}`);
  console.log(`db:migrate: ${applied.length} applied, ${skipped.length} already applied`);
} catch (error) {
  console.error(
    `db:migrate: failed: ${error instanceof Error ? error.name : 'error'}: ${error instanceof Error ? error.message : ''}`,
  );
  process.exitCode = 1;
} finally {
  await client.end();
}
