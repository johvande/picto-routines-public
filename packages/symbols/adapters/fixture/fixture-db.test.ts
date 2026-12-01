import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryAssetStore } from '../../src/assets.js';
import { readMvpConcepts } from '../../src/concepts.js';
import { reportFileName } from '../../src/import.js';
import { checkLicences } from '../../src/licence-gate.js';
import { createSymbolLibrary } from '../../src/library.js';
import { PgSymbolRepository } from '../../src/pg-repository.js';
import { createTestSchema } from '../../src/testing/pg-test-db.js';
import { FIXTURE_SET_ID, FIXTURE_VERSION, createFixtureAdapter, symbolIdFor } from './index.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];

const TABLES = [
  'concepts',
  'concept_labels',
  'symbol_sets',
  'symbols',
  'symbol_concepts',
  'symbol_embeddings',
];

if (databaseUrl) {
  describe('fixture import into PostgreSQL (database)', () => {
    let db: Awaited<ReturnType<typeof createTestSchema>>;
    beforeAll(async () => {
      db = await createTestSchema(databaseUrl);
    });
    afterAll(async () => {
      await db.drop();
    });

    /** Every row of every symbol table with its xmin, so any write shows up. */
    async function snapshot() {
      const out: Record<string, unknown[]> = {};
      for (const table of TABLES) {
        out[table] = (
          await db.pool.query(
            `SELECT xmin::text AS xmin, t::text AS row FROM ${table} t ORDER BY 2`,
          )
        ).rows;
      }
      return out;
    }

    it('imports at least 150 symbols, and a rerun changes nothing', async () => {
      const repo = new PgSymbolRepository(db.pool);
      const assets = new MemoryAssetStore();
      const reportDir = await mkdtemp(join(tmpdir(), 'fixture-db-'));
      const run = async () => {
        await repo.upsertConcepts(await readMvpConcepts());
        return createFixtureAdapter({ repo, assets, reportDir }).import({}, FIXTURE_VERSION);
      };

      const first = await run();
      expect(first.run.outcome).toBe('imported');
      expect(first.counts.stored).toBeGreaterThanOrEqual(150);
      const { rows } = await db.pool.query('SELECT count(*)::int AS n FROM symbols');
      expect(rows[0]?.n).toBe(first.counts.stored);

      const file = join(reportDir, reportFileName(FIXTURE_SET_ID, FIXTURE_VERSION));
      const reportBefore = await readFile(file, 'utf8');
      const before = await snapshot();
      const writes = assets.writes;

      const second = await run();
      expect(second.run).toEqual({ outcome: 'unchanged', assetsWritten: 0, assetsUnchanged: 0 });
      expect(await snapshot()).toEqual(before);
      expect(assets.writes).toBe(writes);
      expect(await readFile(file, 'utf8')).toBe(reportBefore);
    });

    it('serves imported symbols through the library', async () => {
      const library = createSymbolLibrary(new PgSymbolRepository(db.pool));
      const ref = {
        setId: FIXTURE_SET_ID,
        setVersion: FIXTURE_VERSION,
        symbolId: symbolIdFor('hygiene.brush-teeth'),
      };
      expect((await library.get(ref)).keywords['nl-BE']).toContain('Tanden poetsen');
      expect(await library.conceptsFor(ref)).toEqual(['hygiene.brush-teeth']);
    });

    it('returns one de-duplicated credit line for a page of fixture symbols', async () => {
      const library = createSymbolLibrary(new PgSymbolRepository(db.pool));
      const ref = (concept: string) => ({
        setId: FIXTURE_SET_ID,
        setVersion: FIXTURE_VERSION,
        symbolId: symbolIdFor(concept),
      });
      const page = [ref('hygiene.brush-teeth'), ref('daily.get-up'), ref('hygiene.brush-teeth')];
      expect(await library.attribution(page)).toEqual([
        {
          setId: FIXTURE_SET_ID,
          setVersion: FIXTURE_VERSION,
          text: 'Placeholder symbols generated for development (CC0 1.0)',
          licence: 'CC0-1.0',
        },
      ]);
    });

    it('licence gate reads PostgreSQL: refuses the fixture set in release, passes in dev', async () => {
      const repo = new PgSymbolRepository(db.pool);
      const fixture = { setId: FIXTURE_SET_ID, setVersion: FIXTURE_VERSION };
      const release = await checkLicences(repo, { release: true, enabledSets: [fixture] });
      expect(release).toEqual({
        ok: false,
        release: true,
        problems: [{ ...fixture, reason: 'not-cleared' }],
      });
      const dev = await checkLicences(repo, { release: false, enabledSets: [fixture] });
      expect(dev.ok).toBe(true);
      const missing = { setId: FIXTURE_SET_ID, setVersion: '0.0.0-missing' };
      expect(
        (await checkLicences(repo, { release: true, enabledSets: [missing] })).problems,
      ).toEqual([{ ...missing, reason: 'not-imported' }]);
    });
  });
} else {
  describe.skip('fixture import into PostgreSQL (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
