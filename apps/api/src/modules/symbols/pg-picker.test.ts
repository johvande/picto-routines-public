// The picker source on the symbols module's tables (S-23): every symbol of the enabled sets
// with its concept, category, name and search words in the locale. The fake-query tests pin
// the row mapping; the database test runs the query on the real symbols migrations.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import { createPgSymbolPickerSource, type CreditsQuery } from './index.js';

const row = (over: Record<string, unknown> = {}) => ({
  set_id: 'test-set',
  set_version: '1.0.0',
  symbol_id: 'daily--get-up',
  keywords: { 'nl-BE': ['Opstaan', 'uit bed komen'], en: ['Get up'] },
  concept_id: 'daily.get-up',
  category: 'daily',
  label_locale: 'nl-BE',
  label: 'Opstaan',
  synonyms: ['wakker worden'],
  ...over,
});

describe('createPgSymbolPickerSource (fake query)', () => {
  it('names an entry by the concept label in the locale, with every search word', async () => {
    let values: unknown[] = [];
    const query: CreditsQuery = (_sql, v) => {
      values = v;
      return Promise.resolve([row()]);
    };
    const source = createPgSymbolPickerSource(query, [{ setId: 'test-set', setVersion: '1.0.0' }]);
    expect(await source.list('nl-BE')).toEqual([
      {
        conceptId: 'daily.get-up',
        category: 'daily',
        ref: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'daily--get-up' },
        name: 'Opstaan',
        terms: ['Opstaan', 'wakker worden', 'uit bed komen'],
        imageUrl: null,
      },
    ]);
    expect(values).toEqual([['test-set'], ['1.0.0'], ['nl-BE', 'nl']]);
  });

  it('prefers the exact locale label over the language label', async () => {
    const source = createPgSymbolPickerSource(
      () =>
        Promise.resolve([
          row({ label_locale: 'nl', label: 'Opstaan (nl)', synonyms: [] }),
          row({ label_locale: 'nl-BE', label: 'Opstaan', synonyms: [] }),
        ]),
      [{ setId: 'test-set', setVersion: '1.0.0' }],
    );
    const [only, ...rest] = await source.list('nl-BE');
    expect(rest).toEqual([]);
    expect(only?.name).toBe('Opstaan');
  });

  it('falls back to the first keyword of the language, then the concept ID', async () => {
    const source = createPgSymbolPickerSource(
      () =>
        Promise.resolve([
          row({ label_locale: null, label: null, synonyms: null }),
          row({
            symbol_id: 'x',
            concept_id: 'daily.x',
            keywords: {},
            label_locale: null,
            label: null,
            synonyms: null,
          }),
        ]),
      [{ setId: 'test-set', setVersion: '1.0.0' }],
    );
    expect((await source.list('nl-NL')).map((e) => e.name)).toEqual(['Opstaan', 'daily.x']);
  });

  it('does not query when no set is enabled', async () => {
    let calls = 0;
    const source = createPgSymbolPickerSource(() => {
      calls += 1;
      return Promise.resolve([]);
    }, []);
    expect(await source.list('nl-BE')).toEqual([]);
    expect(calls).toBe(0);
  });
});

const databaseUrl = process.env['PICTO_DATABASE_URL'];

if (databaseUrl) {
  describe('createPgSymbolPickerSource (database)', () => {
    const schema = `picker_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;

    beforeAll(async () => {
      // public as well: the vector extension the symbols migration needs lives there, as in
      // packages/symbols/src/testing/pg-test-db.ts.
      pool = new pg.Pool({
        connectionString: databaseUrl,
        options: `-c search_path=${schema},public`,
      });
      await pool.query(`CREATE SCHEMA ${schema}`);
      const client = await pool.connect();
      try {
        await runMigrations(
          client,
          moduleMigrationSources().filter((s) => s.module === 'symbols'),
        );
      } finally {
        client.release();
      }
      await pool.query(`INSERT INTO concepts (concept_id, category) VALUES
        ('daily.get-up', 'daily'), ('hygiene.bath', 'hygiene'), ('hygiene.old', 'hygiene')`);
      await pool.query(`UPDATE concepts SET deprecated = true WHERE concept_id = 'hygiene.old'`);
      await pool.query(`INSERT INTO concept_labels (concept_id, locale, label, synonyms) VALUES
        ('daily.get-up', 'nl-BE', 'Opstaan', '{uit bed komen}'),
        ('hygiene.bath', 'nl-BE', 'Bad', '{}'),
        ('hygiene.bath', 'en', 'Bath', '{}')`);
      for (const version of ['1', '2']) {
        await pool.query(
          `INSERT INTO symbol_sets (set_id, set_version, name, licence, attribution,
             commercial_use_cleared, imported_at, source_checksum, symbol_count)
           VALUES ('pick-set', $1, 'Pick set', 'CC0-1.0', 'Credit', false, now(), $2, 3)`,
          [version, '0'.repeat(64)],
        );
        for (const [symbolId, conceptId] of [
          ['get-up', 'daily.get-up'],
          ['bath', 'hygiene.bath'],
          ['old', 'hygiene.old'],
        ] as const) {
          await pool.query(
            `INSERT INTO symbols (set_id, set_version, symbol_id, record)
             VALUES ('pick-set', $1, $2, $3::jsonb)`,
            [version, symbolId, JSON.stringify({ keywords: { 'nl-BE': [`kw-${symbolId}`] } })],
          );
          await pool.query(
            `INSERT INTO symbol_concepts (set_id, set_version, symbol_id, concept_id, method, confidence)
             VALUES ('pick-set', $1, $2, $3, 'adapter', 1)`,
            [version, symbolId, conceptId],
          );
        }
      }
    });

    afterAll(async () => {
      // The schema is dropped by the global teardown (vitest.db-teardown.ts, S10-7).
      await pool.end();
    });

    it('lists the enabled set version only, without deprecated concepts', async () => {
      const query: CreditsQuery = async (sql, values) => (await pool.query(sql, values)).rows;
      const source = createPgSymbolPickerSource(query, [{ setId: 'pick-set', setVersion: '2' }]);
      const entries = await source.list('nl-BE');
      expect(
        entries.map((e) => [e.ref.setVersion, e.ref.symbolId, e.category, e.name, e.terms]).sort(),
      ).toEqual([
        ['2', 'bath', 'hygiene', 'Bad', ['Bad', 'kw-bath']],
        ['2', 'get-up', 'daily', 'Opstaan', ['Opstaan', 'uit bed komen', 'kw-get-up']],
      ]);
    });
  });
} else {
  describe.skip('createPgSymbolPickerSource (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
