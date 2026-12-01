import type { SymbolMetadataRecord } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConceptListEntry } from './concepts.js';
import { PgSymbolRepository } from './pg-repository.js';
import { MemorySymbolRepository, SetExistsError, type SymbolRepository } from './repository.js';
import { createTestSchema } from './testing/pg-test-db.js';
import type { SymbolSetInfo } from './types.js';

const concept = (
  id: string,
  label: string,
  extra: Partial<ConceptListEntry> = {},
): ConceptListEntry => ({
  id,
  category: id.split('.')[0] ?? id,
  partOfDay: ['morning'],
  deprecated: false,
  labels: {
    'nl-BE': { label, synonyms: ['syn'], reviewStatus: 'draft' },
    en: { label: `${label} (en)`, synonyms: [], reviewStatus: 'draft' },
  },
  ...extra,
});

const concepts = [
  concept('meal.breakfast', 'Ontbijt'),
  concept('meal.brunch', 'Brunch', { deprecated: true, replacedBy: 'meal.breakfast' }),
  concept('hygiene.brush-teeth', 'Tanden poetsen'),
];

const info: SymbolSetInfo = {
  setId: 'test-set',
  setVersion: '1.0.0',
  name: 'Test set',
  licence: { spdxOrName: 'CC0-1.0', attribution: 'Test symbols', commercialUseCleared: false },
};

const record = (symbolId: string, conceptIds: [string, ...string[]]): SymbolMetadataRecord => ({
  schemaVersion: '1.0.0',
  setId: info.setId,
  setVersion: info.setVersion,
  symbolId,
  asset: { path: `symbols/test-set/1.0.0/${symbolId}.svg`, format: 'svg', sha256: 'a'.repeat(64) },
  licence: info.licence,
  conceptIds,
  keywords: { 'nl-BE': ['ontbijt'] },
  tags: { category: 'meal', colour: 'colour' },
});

const ref = (symbolId: string) => ({ setId: info.setId, setVersion: info.setVersion, symbolId });

async function seedSet(repo: SymbolRepository) {
  await repo.upsertConcepts(concepts);
  await repo.insertSet({
    info,
    sourceChecksum: 'b'.repeat(64),
    importedAt: new Date('2026-10-31T08:00:00.000Z'),
    records: [
      record('ontbijt', ['meal.breakfast']),
      record('poetsen', ['hygiene.brush-teeth', 'meal.breakfast']),
    ],
    mappings: [
      {
        symbolId: 'ontbijt',
        conceptId: 'meal.breakfast',
        method: 'adapter',
        confidence: 1,
        reviewed: true,
      },
      {
        symbolId: 'poetsen',
        conceptId: 'hygiene.brush-teeth',
        method: 'adapter',
        confidence: 1,
        reviewed: true,
      },
      {
        symbolId: 'poetsen',
        conceptId: 'meal.breakfast',
        method: 'keyword',
        confidence: 0.5,
        reviewed: false,
      },
    ],
  });
}

function contract(name: string, make: () => Promise<SymbolRepository>) {
  describe(name, () => {
    it('inserts concepts once, then reports them unchanged', async () => {
      const repo = await make();
      expect(await repo.upsertConcepts(concepts)).toEqual({
        concepts: { inserted: 3, updated: 0, unchanged: 0 },
        labels: { inserted: 6, updated: 0, unchanged: 0 },
      });
      expect(await repo.upsertConcepts(concepts)).toEqual({
        concepts: { inserted: 0, updated: 0, unchanged: 3 },
        labels: { inserted: 0, updated: 0, unchanged: 6 },
      });
    });

    it('updates only the label that changed', async () => {
      const repo = await make();
      await repo.upsertConcepts(concepts);
      const changed = concepts.map((c) =>
        c.id === 'meal.breakfast'
          ? {
              ...c,
              labels: {
                ...c.labels,
                'nl-BE': { label: 'Ontbijten', synonyms: [], reviewStatus: 'reviewed' as const },
              },
            }
          : c,
      );
      expect(await repo.upsertConcepts(changed)).toEqual({
        concepts: { inserted: 0, updated: 0, unchanged: 3 },
        labels: { inserted: 0, updated: 1, unchanged: 5 },
      });
    });

    it('lists concepts as they were written, sorted by ID', async () => {
      const repo = await make();
      await repo.upsertConcepts(concepts);
      expect(await repo.listConcepts()).toEqual(
        [...concepts].sort((a, b) => (a.id < b.id ? -1 : 1)),
      );
    });

    it('stores a set with its records and mappings', async () => {
      const repo = await make();
      await seedSet(repo);
      expect(await repo.findSet(info.setId, info.setVersion)).toEqual({
        info,
        sourceChecksum: 'b'.repeat(64),
        importedAt: new Date('2026-10-31T08:00:00.000Z'),
        symbolCount: 2,
      });
      expect(await repo.findSet(info.setId, '2.0.0')).toBeUndefined();
      expect(await repo.getSymbol(ref('poetsen'))).toEqual(
        record('poetsen', ['hygiene.brush-teeth', 'meal.breakfast']),
      );
      expect(await repo.getSymbol(ref('nope'))).toBeUndefined();
      expect(await repo.conceptsFor(ref('poetsen'))).toEqual([
        'hygiene.brush-teeth',
        'meal.breakfast',
      ]);
      expect(await repo.conceptsFor(ref('nope'))).toEqual([]);
    });

    it('lists the stored records and mappings of a set, sorted', async () => {
      const repo = await make();
      await seedSet(repo);
      expect((await repo.listSymbols(info.setId, info.setVersion)).map((r) => r.symbolId)).toEqual([
        'ontbijt',
        'poetsen',
      ]);
      expect(await repo.listMappings(info.setId, info.setVersion)).toEqual([
        {
          symbolId: 'ontbijt',
          conceptId: 'meal.breakfast',
          method: 'adapter',
          confidence: 1,
          reviewed: true,
        },
        {
          symbolId: 'poetsen',
          conceptId: 'hygiene.brush-teeth',
          method: 'adapter',
          confidence: 1,
          reviewed: true,
        },
        {
          symbolId: 'poetsen',
          conceptId: 'meal.breakfast',
          method: 'keyword',
          confidence: 0.5,
          reviewed: false,
        },
      ]);
      expect(await repo.listMappings(info.setId, '9')).toEqual([]);
    });

    it('lists the symbols of one set version that map to a concept, by symbol ID', async () => {
      const repo = await make();
      await seedSet(repo);
      expect(await repo.symbolsForConcept(info.setId, info.setVersion, 'meal.breakfast')).toEqual([
        'ontbijt',
        'poetsen',
      ]);
      expect(
        await repo.symbolsForConcept(info.setId, info.setVersion, 'hygiene.brush-teeth'),
      ).toEqual(['poetsen']);
      expect(await repo.symbolsForConcept(info.setId, info.setVersion, 'meal.brunch')).toEqual([]);
      expect(await repo.symbolsForConcept(info.setId, '9', 'meal.breakfast')).toEqual([]);
      expect(await repo.symbolsForConcept('other-set', info.setVersion, 'meal.breakfast')).toEqual(
        [],
      );
    });

    it('refuses a second insert of the same set version', async () => {
      const repo = await make();
      await seedSet(repo);
      await expect(seedSet(repo)).rejects.toThrow(SetExistsError);
      expect((await repo.findSet(info.setId, info.setVersion))?.symbolCount).toBe(2);
    });
  });
}

contract('MemorySymbolRepository', async () => new MemorySymbolRepository());

const databaseUrl = process.env['PICTO_DATABASE_URL'];
if (databaseUrl) {
  let db: Awaited<ReturnType<typeof createTestSchema>> | undefined;
  const dbs: NonNullable<typeof db>[] = [];
  // Each test gets its own schema, like the fresh memory repository.
  contract('PgSymbolRepository (database)', async () => {
    const created = await createTestSchema(databaseUrl);
    dbs.push(created);
    return new PgSymbolRepository(created.pool);
  });

  describe('PgSymbolRepository writes (database)', () => {
    beforeAll(async () => {
      db = await createTestSchema(databaseUrl);
    });
    afterAll(async () => {
      await db?.drop();
      for (const d of dbs) await d.drop();
    });

    it('does not touch concept rows whose data is unchanged', async () => {
      if (!db) throw new Error('no db');
      const repo = new PgSymbolRepository(db.pool);
      await repo.upsertConcepts(concepts);
      const versions = async () =>
        (
          await db!.pool.query(
            `SELECT c.concept_id, c.xmin::text AS c, l.locale, l.xmin::text AS l
               FROM concepts c JOIN concept_labels l USING (concept_id) ORDER BY 1, 3`,
          )
        ).rows;
      const before = await versions();
      await repo.upsertConcepts(concepts);
      expect(await versions()).toEqual(before);
    });
  });
} else {
  describe.skip('PgSymbolRepository (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
