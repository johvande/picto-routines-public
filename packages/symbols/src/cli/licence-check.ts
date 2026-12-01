// `pnpm symbols:licence-check [--profile <name>]`: the release licence gate (PIC-07).
// Reads the profile's enabled sets from config/symbol-sets.json and their licences from
// PICTO_DATABASE_URL. Exits 1 when a release profile has a problem; other profiles print
// warnings and exit 0. Logic and exit codes: licence-check-run.ts.
import pg from 'pg';
import { PgSymbolRepository } from '../pg-repository.js';
import { loadSymbolSetConfig } from '../symbol-sets-config.js';
import { runLicenceCheck } from './licence-check-run.js';

process.exitCode = await runLicenceCheck({
  argv: process.argv.slice(2),
  env: process.env,
  loadConfig: () => loadSymbolSetConfig(),
  openRepository(databaseUrl) {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
    return { repo: new PgSymbolRepository(pool), close: () => pool.end() };
  },
  out: (line) => console.log(line),
  err: (line) => console.error(line),
});
