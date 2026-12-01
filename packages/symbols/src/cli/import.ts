// `pnpm symbols:import --set <setId> --version <v> [--source <dir>] [--report-dir <dir>]`
// Seeds the MVP concept list, then runs the set's adapter. Needs PICTO_DATABASE_URL and
// the PICTO_S3_* settings (the root script adds them from the local stack). Prints IDs
// and counts only.
import { join } from 'node:path';
import pg from 'pg';
import { adapterFor } from '../../adapters/index.js';
import { readMvpConcepts } from '../concepts.js';
import { PgSymbolRepository } from '../pg-repository.js';
import { S3AssetStore, s3ConfigFromEnv } from '../s3-assets.js';
import { parseImportArgs } from './import-args.js';

export const DEFAULT_REPORT_DIR = join(import.meta.dirname, '..', '..', '..', '..', 'imports');

function fail(message: string): never {
  console.error(`symbols:import: ${message}`);
  process.exit(1);
}

let args;
try {
  args = parseImportArgs(process.argv.slice(2));
} catch (error) {
  fail(`${error instanceof Error ? error.message : 'bad arguments'}`);
}
const databaseUrl = process.env['PICTO_DATABASE_URL']?.trim();
if (!databaseUrl) fail('PICTO_DATABASE_URL is not set');
const s3 = s3ConfigFromEnv(process.env);
if (!s3) fail('PICTO_S3_ENDPOINT and S3 credentials are not set');

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
try {
  const repo = new PgSymbolRepository(pool);
  const seeded = await repo.upsertConcepts(await readMvpConcepts());
  console.log(
    `symbols:import: concepts ${JSON.stringify(seeded.concepts)}, labels ${JSON.stringify(seeded.labels)}`,
  );
  const reportDir = args.reportDir ?? DEFAULT_REPORT_DIR;
  const adapter = adapterFor(args.setId, { repo, assets: new S3AssetStore(s3), reportDir });
  const report = await adapter.import(args.source ? { path: args.source } : {}, args.version);
  console.log(`symbols:import: ${report.setId} ${report.setVersion} ${report.run.outcome}`);
  console.log(
    `symbols:import: counts ${JSON.stringify(report.counts)}, assets ${JSON.stringify(report.run)}`,
  );
  console.log(`symbols:import: report in ${reportDir}`);
} catch (error) {
  console.error(
    `symbols:import: failed: ${error instanceof Error ? `${error.name}: ${error.message}` : 'error'}`,
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
