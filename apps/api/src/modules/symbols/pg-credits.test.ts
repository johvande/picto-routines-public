import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgCreditsSource, type CreditsQuery } from './index.js';

const row = {
  set_id: 'credit-b',
  set_version: '1',
  name: 'Set B',
  licence: 'CC0-1.0',
  attribution: 'Credit B',
  source_url: null,
};

describe('createPgCreditsSource (fake query)', () => {
  it('returns imported enabled sets in config order and skips sets not imported', async () => {
    const query: CreditsQuery = () =>
      Promise.resolve([
        row,
        {
          ...row,
          set_id: 'credit-a',
          name: 'Set A',
          attribution: 'Credit A',
          source_url: 'https://example.org/a',
        },
      ]);
    const source = createPgCreditsSource(query, [
      { setId: 'credit-a', setVersion: '1' },
      { setId: 'missing', setVersion: '1' },
      { setId: 'credit-b', setVersion: '1' },
    ]);
    expect(await source.listCredits()).toEqual([
      {
        setId: 'credit-a',
        setVersion: '1',
        name: 'Set A',
        licence: 'CC0-1.0',
        attribution: 'Credit A',
        sourceUrl: 'https://example.org/a',
      },
      {
        setId: 'credit-b',
        setVersion: '1',
        name: 'Set B',
        licence: 'CC0-1.0',
        attribution: 'Credit B',
      },
    ]);
  });

  it('does not query when no set is enabled', async () => {
    let calls = 0;
    const source = createPgCreditsSource(() => {
      calls += 1;
      return Promise.resolve([]);
    }, []);
    expect(await source.listCredits()).toEqual([]);
    expect(calls).toBe(0);
  });
});

const databaseUrl = process.env['PICTO_DATABASE_URL'];

if (databaseUrl) {
  describe('createPgCreditsSource (database)', () => {
    const schema = `credits_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: databaseUrl, options: `-c search_path=${schema}` });
      await pool.query(`CREATE SCHEMA ${schema}`);
      // Only the columns the credits query reads, in the shape of the symbols migration.
      await pool.query(`CREATE TABLE symbol_sets (
        set_id text NOT NULL, set_version text NOT NULL, name text NOT NULL,
        licence text NOT NULL, attribution text NOT NULL, source_url text,
        PRIMARY KEY (set_id, set_version))`);
      await pool.query(
        `INSERT INTO symbol_sets VALUES
          ('credit-a', '1', 'Set A', 'CC0-1.0', 'Credit A', 'https://example.org/a'),
          ('credit-a', '2', 'Set A v2', 'CC0-1.0', 'Credit A2', NULL),
          ('credit-b', '1', 'Set B', 'CC-BY-4.0', 'Credit B', NULL)`,
      );
    });

    afterAll(async () => {
      // The schema is dropped by the global teardown (vitest.db-teardown.ts, S10-7).
      await pool.end();
    });

    it('reads only the enabled set versions', async () => {
      const query: CreditsQuery = async (sql, values) => (await pool.query(sql, values)).rows;
      const source = createPgCreditsSource(query, [
        { setId: 'credit-b', setVersion: '1' },
        { setId: 'credit-a', setVersion: '2' },
      ]);
      expect((await source.listCredits()).map((c) => [c.setId, c.setVersion, c.name])).toEqual([
        ['credit-b', '1', 'Set B'],
        ['credit-a', '2', 'Set A v2'],
      ]);
    });
  });
} else {
  describe.skip('createPgCreditsSource (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
