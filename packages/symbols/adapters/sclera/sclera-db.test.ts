import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MemoryAssetStore } from '../../src/assets.js';
import { readMvpConcepts } from '../../src/concepts.js';
import { checkLicences } from '../../src/licence-gate.js';
import { createSymbolLibrary } from '../../src/library.js';
import { PgSymbolRepository } from '../../src/pg-repository.js';
import { createTestSchema } from '../../src/testing/pg-test-db.js';
import {
  SCLERA_LICENCE,
  SCLERA_SET_ID,
  SCLERA_VERSION,
  createScleraAdapter,
  readConceptMap,
  symbolIdForFile,
} from './index.js';
import { writeSyntheticBundle } from './synthetic-bundle.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];

if (databaseUrl) {
  describe('Sclera import into PostgreSQL (database, synthetic bundle)', () => {
    let db: Awaited<ReturnType<typeof createTestSchema>>;
    let source: string;
    const sclera = { setId: SCLERA_SET_ID, setVersion: SCLERA_VERSION };

    beforeAll(async () => {
      db = await createTestSchema(databaseUrl);
      // Synthetic PNGs under every committed file name: no Sclera image enters the repo.
      source = await mkdtemp(join(tmpdir(), 'sclera-db-bundle-'));
      await writeSyntheticBundle(source, Object.values(await readConceptMap()));
    });
    afterAll(async () => {
      await db.drop();
    });

    it('imports one record per mapped concept, and a rerun is unchanged', async () => {
      const repo = new PgSymbolRepository(db.pool);
      const assets = new MemoryAssetStore();
      const reportDir = await mkdtemp(join(tmpdir(), 'sclera-db-report-'));
      const run = async () => {
        await repo.upsertConcepts(await readMvpConcepts());
        return createScleraAdapter({ repo, assets, reportDir }).import(
          { path: source },
          SCLERA_VERSION,
        );
      };
      const map = await readConceptMap();
      const first = await run();
      expect(first.run.outcome).toBe('imported');
      expect(first.counts.stored).toBe(Object.keys(map).length);
      expect(first.counts.reviewedMappings).toBe(0);
      const { rows } = await db.pool.query(
        'SELECT count(*)::int AS n FROM symbols WHERE set_id = $1',
        [SCLERA_SET_ID],
      );
      expect(rows[0]?.n).toBe(first.counts.stored);
      expect((await run()).run.outcome).toBe('unchanged');
      // Two full imports into PostgreSQL: the default 5 s is too short when turbo runs
      // every package's tests in parallel (same cause as the S-05 fixture DB test).
    }, 30_000);

    it('serves records with the Sclera licence and the concept label as first keyword', async () => {
      const library = createSymbolLibrary(new PgSymbolRepository(db.pool));
      const map = await readConceptMap();
      const ref = { ...sclera, symbolId: symbolIdForFile(map['hygiene.brush-teeth'] ?? '') };
      const record = await library.get(ref);
      expect(record.licence).toEqual(SCLERA_LICENCE);
      expect(record.tags.colour).toBe('bw');
      expect(record.asset.format).toBe('png');
      expect(record.keywords['nl-BE']?.[0]).toBe('Tanden poetsen');
      expect(await library.conceptsFor(ref)).toEqual(['hygiene.brush-teeth']);
      expect(await library.symbolsFor('hygiene.brush-teeth', sclera)).toEqual([ref.symbolId]);
    });

    it('returns one de-duplicated Sclera credit line for a page of symbols', async () => {
      const library = createSymbolLibrary(new PgSymbolRepository(db.pool));
      const map = await readConceptMap();
      const ref = (concept: string) => ({
        ...sclera,
        symbolId: symbolIdForFile(map[concept] ?? ''),
      });
      const page = [ref('hygiene.brush-teeth'), ref('daily.get-up'), ref('hygiene.brush-teeth')];
      expect(await library.attribution(page)).toEqual([
        {
          ...sclera,
          text: 'Pictogrammen: Sclera vzw, www.sclera.be',
          licence: 'CC-BY-NC-2.0-BE',
          sourceUrl: 'https://www.sclera.be/nl/picto/copyright',
        },
      ]);
    });

    it('licence gate: refused in a release profile, allowed with a warning in development', async () => {
      const repo = new PgSymbolRepository(db.pool);
      expect(await checkLicences(repo, { release: true, enabledSets: [sclera] })).toEqual({
        ok: false,
        release: true,
        problems: [{ ...sclera, reason: 'not-cleared' }],
      });
      expect(await checkLicences(repo, { release: false, enabledSets: [sclera] })).toEqual({
        ok: true,
        release: false,
        problems: [{ ...sclera, reason: 'not-cleared' }],
      });
    });
  });
} else {
  describe.skip('Sclera import into PostgreSQL (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
