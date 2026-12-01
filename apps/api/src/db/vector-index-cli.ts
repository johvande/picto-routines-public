// `pnpm symbols:index`: builds the vector index of every enabled symbol set of the profile
// (PICTO_ENV, config/symbol-sets.json) for every registry language, with the embedding model
// of PICTO_EMBEDDINGS_BASE_URL and PICTO_EMBEDDINGS_MODEL (S09-11, W-4). Idempotent: a build
// whose model and index version match is reported `unchanged`. Run it after
// `pnpm symbols:import` and after a model change. Prints set IDs, locales and counts only.
import { localeRegistry } from '@picto/i18n';
import { buildVectorIndex, embedderFromEnv, loadRetrievalConfig } from '@picto/retrieval';
import { PgSymbolEmbeddingStore, PgSymbolRepository } from '@picto/symbols';
import pg from 'pg';
import { readEnabledSets } from '../modules/symbols/index.js';

function fail(message: string): never {
  throw new Error(message);
}

const databaseUrl = process.env['PICTO_DATABASE_URL']?.trim();
if (!databaseUrl) {
  console.error(`symbols:index: PICTO_DATABASE_URL is not set`);
  process.exit(1);
}
const profile = process.env['PICTO_ENV']?.trim() || 'development';

const pool = new pg.Pool({ connectionString: databaseUrl, max: 2 });
try {
  const sets = await readEnabledSets(profile);
  if (sets.length === 0) fail(`profile ${profile} enables no symbol set`);
  const embedder = embedderFromEnv(process.env);
  const config = await loadRetrievalConfig();
  const repo = new PgSymbolRepository(pool);
  const store = new PgSymbolEmbeddingStore(pool);
  const locales = localeRegistry.locales.map((l) => l.defaultLocale);
  let indexed = 0;
  for (const set of sets) {
    const reports = await buildVectorIndex({ source: repo, store, embedder, set, locales, config });
    for (const r of reports) {
      if (r.outcome === 'empty') continue;
      indexed += 1;
      console.log(
        `symbols:index: ${set.setId} ${set.setVersion} ${r.locale} ${r.outcome} ` +
          `(${r.symbols} symbols, ${r.dimensions ?? 0} dimensions, model ${r.modelId})`,
      );
    }
    const empty = reports.filter((r) => r.outcome === 'empty').length;
    console.log(
      `symbols:index: ${set.setId} ${set.setVersion} done, ${empty} languages without documents`,
    );
  }
  if (indexed === 0) fail('no documents to index');
} catch (error) {
  console.error(
    `symbols:index: failed: ${error instanceof Error ? `${error.name}: ${error.message}` : 'error'}`,
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
