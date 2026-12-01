// Whether a swapped or added picture may go on a card (S-23 review): only from an enabled set
// version, and in a release profile only when the set and the symbol record are cleared for
// commercial use, as the licence gate checks them. The fake-query tests pin when the database
// is asked; the database test runs the query on the real symbols migrations.
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import { createPgSymbolUseCheck, type CreditsQuery } from './index.js';

const enabledSets = [{ setId: 'use-set', setVersion: '2' }];
const ref = (over: Partial<{ setId: string; setVersion: string; symbolId: string }> = {}) => ({
  setId: 'use-set',
  setVersion: '2',
  symbolId: 'bath',
  ...over,
});

describe('createPgSymbolUseCheck (fake query)', () => {
  const counting = (rows: Record<string, unknown>[]) => {
    const calls: unknown[][] = [];
    const query: CreditsQuery = (_sql, values) => {
      calls.push(values);
      return Promise.resolve(rows);
    };
    return { query, calls };
  };

  it('refuses a set or set version that is not enabled, without a query', async () => {
    const { query, calls } = counting([{ ok: 1 }]);
    for (const release of [false, true]) {
      const check = createPgSymbolUseCheck(query, { release, enabledSets });
      expect(await check.usable(ref({ setId: 'other-set' }))).toBe(false);
      expect(await check.usable(ref({ setVersion: '1' }))).toBe(false);
    }
    expect(calls).toEqual([]);
  });

  it('allows an enabled set outside a release profile without a licence query', async () => {
    const { query, calls } = counting([]);
    const check = createPgSymbolUseCheck(query, { release: false, enabledSets });
    expect(await check.usable(ref())).toBe(true);
    expect(calls).toEqual([]);
  });

  it('asks the database for the licence in a release profile', async () => {
    const cleared = counting([{ ok: 1 }]);
    const release = { release: true, enabledSets };
    expect(await createPgSymbolUseCheck(cleared.query, release).usable(ref())).toBe(true);
    expect(cleared.calls).toEqual([['use-set', '2', 'bath']]);
    const notCleared = counting([]);
    expect(await createPgSymbolUseCheck(notCleared.query, release).usable(ref())).toBe(false);
  });
});

const databaseUrl = process.env['PICTO_DATABASE_URL'];

if (databaseUrl) {
  describe('createPgSymbolUseCheck (database)', () => {
    const schema = `symbol_use_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;
    const query: CreditsQuery = async (sql, values) => (await pool.query(sql, values)).rows;

    beforeAll(async () => {
      // public as well: the vector extension the symbols migration needs lives there.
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
      // Version 1: set not cleared. Version 2: set cleared, one symbol record not cleared.
      for (const [version, setCleared] of [
        ['1', false],
        ['2', true],
      ] as const) {
        await pool.query(
          `INSERT INTO symbol_sets (set_id, set_version, name, licence, attribution,
             commercial_use_cleared, imported_at, source_checksum, symbol_count)
           VALUES ('use-set', $1, 'Use set', 'CC0-1.0', 'Credit', $2, now(), $3, 2)`,
          [version, setCleared, '0'.repeat(64)],
        );
        for (const [symbolId, recordCleared] of [
          ['bath', setCleared],
          ['old', false],
        ] as const) {
          await pool.query(
            `INSERT INTO symbols (set_id, set_version, symbol_id, record)
             VALUES ('use-set', $1, $2, $3::jsonb)`,
            [
              version,
              symbolId,
              JSON.stringify({ licence: { commercialUseCleared: recordCleared } }),
            ],
          );
        }
      }
    });

    afterAll(async () => {
      // The schema is dropped by the global teardown (vitest.db-teardown.ts, S10-7).
      await pool.end();
    });

    it('in a release profile allows only a cleared set and a cleared symbol record', async () => {
      const check = createPgSymbolUseCheck(query, {
        release: true,
        enabledSets: [...enabledSets, { setId: 'use-set', setVersion: '1' }],
      });
      expect(await check.usable(ref())).toBe(true);
      expect(await check.usable(ref({ symbolId: 'old' }))).toBe(false);
      expect(await check.usable(ref({ setVersion: '1' }))).toBe(false);
      expect(await check.usable(ref({ symbolId: 'missing' }))).toBe(false);
    });

    it('outside a release profile allows any symbol of an enabled set version', async () => {
      const check = createPgSymbolUseCheck(query, { release: false, enabledSets });
      expect(await check.usable(ref({ symbolId: 'old' }))).toBe(true);
      expect(await check.usable(ref({ setVersion: '1' }))).toBe(false);
    });
  });
} else {
  describe.skip('createPgSymbolUseCheck (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
