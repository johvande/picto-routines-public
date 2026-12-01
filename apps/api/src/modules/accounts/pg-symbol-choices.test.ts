// Symbol choices against PostgreSQL (S-10, PIC-06, DM-01, PRV-05): IDs only, one row per
// child and concept and per account and concept (ADR-0026, ADR-0029: the set ID is stored
// with the symbol, not part of the key, so memory carries over a set swap), only for the
// parent's own children, deleted with the child and the account, and part of the export.
// Runs when PICTO_DATABASE_URL is set (pnpm test:db, CI); skipped otherwise. The schema is
// dropped by the global teardown (vitest.db-teardown.ts), not here (S10-7).
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import {
  ACCOUNT_SYMBOL_DEFAULTS_TABLE,
  AUTH_TABLES,
  CHILD_TABLES,
  ChildNotFoundError,
  InvalidSymbolChoiceError,
  childProfileStore,
  deleteAccount,
  exportAccountAuthData,
  symbolChoiceStore,
} from './index.js';
import { NO_ACCOUNT_FILES } from './test-support/no-files.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];
const CONCEPT = 'hygiene.brush-teeth';
const SET = 'own-set';
const OTHER_SET = 'other-set';
const char = (codePoint: number) => String.fromCodePoint(codePoint);

if (databaseUrl) {
  describe('symbol choice tables (database)', () => {
    const schema = `symbol_choices_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;
    const database = () => ({ kind: 'postgres' as const, pool });
    const children = () => childProfileStore(database());
    const choices = () => symbolChoiceStore(database());

    beforeAll(async () => {
      pool = new pg.Pool({
        connectionString: databaseUrl,
        options: `-c search_path=${schema}`,
        max: 4,
      });
      await pool.query(`CREATE SCHEMA ${schema}`);
      const client = await pool.connect();
      try {
        await runMigrations(
          client,
          moduleMigrationSources().filter((s) => s.module === 'accounts'),
        );
      } finally {
        client.release();
      }
    });

    afterAll(async () => {
      await pool.end();
    });

    const newUser = async () => {
      const id = `u-${randomBytes(6).toString('hex')}`;
      await pool.query(
        `INSERT INTO ${AUTH_TABLES.user} (id, name, email, "emailVerified") VALUES ($1, '', $2, true)`,
        [id, `${id}@example.org`],
      );
      return id;
    };

    const newChild = async (account: string) =>
      (await children().create(account, { nickname: 'Lukas', ageBand: null })).id;

    const columns = async (table: string) =>
      (
        await pool.query(
          `SELECT column_name, data_type, is_nullable FROM information_schema.columns
           WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
          [schema, table],
        )
      ).rows.map((r) => [r.column_name, r.data_type, r.is_nullable]);

    const primaryKey = async (table: string) =>
      (
        await pool.query(
          `SELECT a.attname FROM pg_index i
             JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
           WHERE i.indrelid = $1::regclass AND i.indisprimary
           ORDER BY array_position(i.indkey::int2[], a.attnum)`,
          [`${schema}.${table}`],
        )
      ).rows.map((r) => r.attname);

    const count = async (table: string, account: string) =>
      (await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE account_id = $1`, [account]))
        .rows[0]?.n;

    it('holds IDs only, no set version and no free text column (DM-01 workspace nullable)', async () => {
      expect(await columns(CHILD_TABLES.symbolChoice)).toEqual([
        ['child_id', 'uuid', 'NO'],
        ['account_id', 'text', 'NO'],
        ['workspace_id', 'uuid', 'YES'],
        ['concept_id', 'text', 'NO'],
        ['set_id', 'text', 'NO'],
        ['symbol_id', 'text', 'NO'],
        ['chosen_at', 'timestamp with time zone', 'NO'],
      ]);
      expect(await columns(ACCOUNT_SYMBOL_DEFAULTS_TABLE)).toEqual([
        ['account_id', 'text', 'NO'],
        ['workspace_id', 'uuid', 'YES'],
        ['concept_id', 'text', 'NO'],
        ['set_id', 'text', 'NO'],
        ['symbol_id', 'text', 'NO'],
        ['chosen_at', 'timestamp with time zone', 'NO'],
      ]);
    });

    it('is keyed on the concept ID, without the set ID (ADR-0026, ADR-0029)', async () => {
      expect(await primaryKey(CHILD_TABLES.symbolChoice)).toEqual(['child_id', 'concept_id']);
      expect(await primaryKey(ACCOUNT_SYMBOL_DEFAULTS_TABLE)).toEqual(['account_id', 'concept_id']);
    });

    it.each([
      ['free text as concept ID', 'Tanden poetsen', SET, 's1'],
      ['a concept ID without a dot', 'brush-teeth', SET, 's1'],
      ['an upper-case set ID', CONCEPT, 'Own', 's1'],
      ['an empty symbol ID', CONCEPT, SET, ''],
      ['a symbol ID with a control character', CONCEPT, SET, `s${char(0x07)}`],
      ['a symbol ID with a zero-width space', CONCEPT, SET, `s${char(0x200b)}1`],
      ['a symbol ID with a right-to-left override', CONCEPT, SET, `s${char(0x202e)}1`],
      ['a symbol ID with a soft hyphen', CONCEPT, SET, `s${char(0xad)}1`],
      ['a symbol ID with a byte order mark', CONCEPT, SET, `${char(0xfeff)}s1`],
      ['a symbol ID with a line separator', CONCEPT, SET, `s${char(0x2028)}1`],
      ['a symbol ID with a tag character', CONCEPT, SET, `s${char(0xe0041)}1`],
      ['a symbol ID longer than 200 characters', CONCEPT, SET, 's'.repeat(201)],
    ])('refuses %s (fail closed)', async (_label, conceptId, setId, symbolId) => {
      const account = await newUser();
      const child = await newChild(account);
      await expect(
        pool.query(
          `INSERT INTO ${CHILD_TABLES.symbolChoice} (child_id, account_id, concept_id, set_id, symbol_id)
           VALUES ($1, $2, $3, $4, $5)`,
          [child, account, conceptId, setId, symbolId],
        ),
      ).rejects.toThrow(/check constraint/);
      await expect(
        pool.query(
          `INSERT INTO ${ACCOUNT_SYMBOL_DEFAULTS_TABLE} (account_id, concept_id, set_id, symbol_id)
           VALUES ($1, $2, $3, $4)`,
          [account, conceptId, setId, symbolId],
        ),
      ).rejects.toThrow(/check constraint/);
    });

    it('accepts a symbol ID in another script, as sets may assign one', async () => {
      const account = await newUser();
      const child = await newChild(account);
      await choices().saveChildChoice({
        accountId: account,
        childId: child,
        conceptId: CONCEPT,
        setId: SET,
        symbolId: 'Ζωή--tanden',
      });
      expect(
        await choices().findChoices({ accountId: account, childId: child, conceptId: CONCEPT }),
      ).toEqual({ child: { setId: SET, symbolId: 'Ζωή--tanden' } });
    });

    it('refuses a child choice row that names another account than the child', async () => {
      const a = await newUser();
      const b = await newUser();
      const child = await newChild(a);
      await expect(
        pool.query(
          `INSERT INTO ${CHILD_TABLES.symbolChoice} (child_id, account_id, concept_id, set_id, symbol_id)
           VALUES ($1, $2, $3, $4, 's1')`,
          [child, b, CONCEPT, SET],
        ),
      ).rejects.toThrow(/foreign key/);
    });

    describe('store', () => {
      it('stores, replaces and finds a child choice and an account default', async () => {
        const a = await newUser();
        const child = await newChild(a);
        const key = { accountId: a, childId: child, conceptId: CONCEPT };
        expect(await choices().findChoices(key)).toEqual({});
        await choices().saveChildChoice({ ...key, setId: SET, symbolId: 's1' });
        await choices().saveChildChoice({ ...key, setId: SET, symbolId: 's2' });
        const def = { accountId: a, conceptId: CONCEPT, setId: SET };
        await choices().saveAccountDefault({ ...def, symbolId: 's3' });
        await choices().saveAccountDefault({ ...def, symbolId: 's4' });
        expect(await choices().findChoices(key)).toEqual({
          child: { setId: SET, symbolId: 's2' },
          account: { setId: SET, symbolId: 's4' },
        });
        expect(await count(CHILD_TABLES.symbolChoice, a)).toBe(1);
        expect(await count(ACCOUNT_SYMBOL_DEFAULTS_TABLE, a)).toBe(1);
        expect(await choices().findChoices({ ...key, conceptId: 'meal.breakfast' })).toEqual({});
      });

      it('a choice in another set replaces the row for that concept; swapping back replaces it again', async () => {
        const a = await newUser();
        const child = await newChild(a);
        const key = { accountId: a, childId: child, conceptId: CONCEPT };
        const def = { accountId: a, conceptId: CONCEPT };
        await choices().saveChildChoice({ ...key, setId: SET, symbolId: 's1' });
        await choices().saveAccountDefault({ ...def, setId: SET, symbolId: 's3' });
        // Read in any active set: the store returns the set the choice was made in.
        expect(await choices().findChoices(key)).toEqual({
          child: { setId: SET, symbolId: 's1' },
          account: { setId: SET, symbolId: 's3' },
        });

        await choices().saveChildChoice({ ...key, setId: OTHER_SET, symbolId: 'b1' });
        await choices().saveAccountDefault({ ...def, setId: OTHER_SET, symbolId: 'b3' });
        expect(await choices().findChoices(key)).toEqual({
          child: { setId: OTHER_SET, symbolId: 'b1' },
          account: { setId: OTHER_SET, symbolId: 'b3' },
        });
        expect(await count(CHILD_TABLES.symbolChoice, a)).toBe(1);
        expect(await count(ACCOUNT_SYMBOL_DEFAULTS_TABLE, a)).toBe(1);

        await choices().saveChildChoiceAndAccountDefault({ ...key, setId: SET, symbolId: 's5' });
        expect(await choices().findChoices(key)).toEqual({
          child: { setId: SET, symbolId: 's5' },
          account: { setId: SET, symbolId: 's5' },
        });
        expect(await count(CHILD_TABLES.symbolChoice, a)).toBe(1);
        expect(await count(ACCOUNT_SYMBOL_DEFAULTS_TABLE, a)).toBe(1);
      });

      it("keeps parents apart: no read of and no write to another parent's child", async () => {
        const a = await newUser();
        const b = await newUser();
        const child = await newChild(a);
        const mine = { accountId: a, childId: child, conceptId: CONCEPT };
        await choices().saveChildChoice({ ...mine, setId: SET, symbolId: 's1' });
        await choices().saveAccountDefault({
          accountId: a,
          conceptId: CONCEPT,
          setId: SET,
          symbolId: 's9',
        });

        const theirs = { ...mine, accountId: b };
        expect(await choices().findChoices(theirs)).toEqual({});
        await expect(
          choices().saveChildChoice({ ...theirs, setId: SET, symbolId: 's2' }),
        ).rejects.toBeInstanceOf(ChildNotFoundError);
        await expect(
          choices().saveChildChoiceAndAccountDefault({ ...theirs, setId: SET, symbolId: 's2' }),
        ).rejects.toBeInstanceOf(ChildNotFoundError);
        expect(await count(CHILD_TABLES.symbolChoice, b)).toBe(0);
        expect(await count(ACCOUNT_SYMBOL_DEFAULTS_TABLE, b)).toBe(0);
        expect(await choices().findChoices(mine)).toEqual({
          child: { setId: SET, symbolId: 's1' },
          account: { setId: SET, symbolId: 's9' },
        });
      });

      it("sibling children of the same parent do not see each other's choices", async () => {
        const a = await newUser();
        const lukas = await newChild(a);
        const anna = await newChild(a);
        await choices().saveChildChoice({
          accountId: a,
          childId: lukas,
          conceptId: CONCEPT,
          setId: SET,
          symbolId: 'for-lukas',
        });
        expect(
          await choices().findChoices({ accountId: a, childId: anna, conceptId: CONCEPT }),
        ).toEqual({});
        await choices().saveChildChoice({
          accountId: a,
          childId: anna,
          conceptId: CONCEPT,
          setId: SET,
          symbolId: 'for-anna',
        });
        expect(
          await choices().findChoices({ accountId: a, childId: lukas, conceptId: CONCEPT }),
        ).toEqual({ child: { setId: SET, symbolId: 'for-lukas' } });
        expect(
          await choices().findChoices({ accountId: a, childId: anna, conceptId: CONCEPT }),
        ).toEqual({ child: { setId: SET, symbolId: 'for-anna' } });
      });

      it('an upsert never overwrites a conflicting row of another account', async () => {
        const a = await newUser();
        const b = await newUser();
        const theirChild = await newChild(b);
        await choices().saveChildChoice({
          accountId: b,
          childId: theirChild,
          conceptId: CONCEPT,
          setId: SET,
          symbolId: 'theirs',
        });
        await choices().saveAccountDefault({
          accountId: b,
          conceptId: CONCEPT,
          setId: SET,
          symbolId: 'their-default',
        });

        await expect(
          choices().saveChildChoice({
            accountId: a,
            childId: theirChild,
            conceptId: CONCEPT,
            setId: OTHER_SET,
            symbolId: 'mine',
          }),
        ).rejects.toBeInstanceOf(ChildNotFoundError);
        await choices().saveAccountDefault({
          accountId: a,
          conceptId: CONCEPT,
          setId: OTHER_SET,
          symbolId: 'my-default',
        });

        expect(
          await choices().findChoices({ accountId: b, childId: theirChild, conceptId: CONCEPT }),
        ).toEqual({
          child: { setId: SET, symbolId: 'theirs' },
          account: { setId: SET, symbolId: 'their-default' },
        });
        const rows = await pool.query(
          `SELECT account_id, symbol_id FROM ${CHILD_TABLES.symbolChoice} WHERE child_id = $1`,
          [theirChild],
        );
        expect(rows.rows).toEqual([{ account_id: b, symbol_id: 'theirs' }]);
      });

      it('saveChildChoiceAndAccountDefault: concurrent writes leave the child row and the default on the same symbol', async () => {
        const a = await newUser();
        const child = await newChild(a);
        const key = { accountId: a, childId: child, conceptId: CONCEPT };
        for (let round = 0; round < 20; round++) {
          await Promise.all(
            ['s-left', 's-right'].map((symbolId) =>
              choices().saveChildChoiceAndAccountDefault({ ...key, setId: SET, symbolId }),
            ),
          );
          const found = await choices().findChoices(key);
          expect(found.child).toBeDefined();
          expect(found.account).toEqual(found.child);
        }
      });

      it('maps a child deleted between the ownership check and the write to ChildNotFoundError', async () => {
        for (const save of ['saveChildChoice', 'saveChildChoiceAndAccountDefault'] as const) {
          const a = await newUser();
          const child = await newChild(a);
          const deleter = await pool.connect();
          try {
            // The delete holds the child row; the save sees the row (not yet committed as
            // deleted), inserts, and its foreign key check waits for the delete to commit.
            await deleter.query('BEGIN');
            await deleter.query(`DELETE FROM ${CHILD_TABLES.profile} WHERE id = $1`, [child]);
            const settled = choices()
              [save]({
                accountId: a,
                childId: child,
                conceptId: CONCEPT,
                setId: SET,
                symbolId: 's1',
              })
              .then(
                () => 'saved',
                (error: unknown) => error,
              );
            await waitForLockedInsert(pool);
            await deleter.query('COMMIT');
            expect(await settled).toBeInstanceOf(ChildNotFoundError);
          } finally {
            deleter.release();
          }
          expect(await count(CHILD_TABLES.symbolChoice, a)).toBe(0);
          expect(await count(ACCOUNT_SYMBOL_DEFAULTS_TABLE, a)).toBe(0);
        }
      });

      it('answers a non-UUID or unknown child as not found, without an SQL error', async () => {
        const a = await newUser();
        for (const childId of ['not-a-uuid', randomUUID()]) {
          const key = { accountId: a, childId, conceptId: CONCEPT };
          expect(await choices().findChoices(key)).toEqual({});
          await expect(
            choices().saveChildChoice({ ...key, setId: SET, symbolId: 's1' }),
          ).rejects.toBeInstanceOf(ChildNotFoundError);
          await expect(
            choices().saveChildChoiceAndAccountDefault({ ...key, setId: SET, symbolId: 's1' }),
          ).rejects.toBeInstanceOf(ChildNotFoundError);
        }
        expect(await count(ACCOUNT_SYMBOL_DEFAULTS_TABLE, a)).toBe(0);
      });

      it('refuses free text before it reaches the database', async () => {
        const a = await newUser();
        const child = await newChild(a);
        const choice = {
          accountId: a,
          childId: child,
          conceptId: 'Tanden poetsen',
          setId: SET,
          symbolId: 's1',
        };
        await expect(choices().saveChildChoice(choice)).rejects.toBeInstanceOf(
          InvalidSymbolChoiceError,
        );
        await expect(choices().saveChildChoiceAndAccountDefault(choice)).rejects.toBeInstanceOf(
          InvalidSymbolChoiceError,
        );
        expect(
          await choices().findChoices({
            accountId: a,
            childId: child,
            conceptId: 'Tanden poetsen',
          }),
        ).toEqual({});
      });
    });

    describe('deletion and export', () => {
      it('deleting a child deletes its choices and keeps the account default', async () => {
        const a = await newUser();
        const child = await newChild(a);
        const key = { accountId: a, childId: child, conceptId: CONCEPT };
        await choices().saveChildChoice({ ...key, setId: SET, symbolId: 's1' });
        await choices().saveAccountDefault({
          accountId: a,
          conceptId: CONCEPT,
          setId: SET,
          symbolId: 's3',
        });
        expect(await children().remove(a, child)).toBe(true);
        expect(await count(CHILD_TABLES.symbolChoice, a)).toBe(0);
        expect(await choices().findChoices(key)).toEqual({
          account: { setId: SET, symbolId: 's3' },
        });
      });

      it('deleteAccount removes choices and defaults of that account only', async () => {
        const a = await newUser();
        const b = await newUser();
        for (const account of [a, b]) {
          const child = await newChild(account);
          await choices().saveChildChoice({
            accountId: account,
            childId: child,
            conceptId: CONCEPT,
            setId: SET,
            symbolId: 's1',
          });
          await choices().saveChildChoice({
            accountId: account,
            childId: child,
            conceptId: 'meal.breakfast',
            setId: SET,
            symbolId: 's2',
          });
          await choices().saveAccountDefault({
            accountId: account,
            conceptId: CONCEPT,
            setId: SET,
            symbolId: 's3',
          });
        }
        expect(await deleteAccount(pool, a, NO_ACCOUNT_FILES)).toMatchObject({
          users: 1,
          childProfiles: 1,
          childSymbolChoices: 2,
          accountSymbolDefaults: 1,
        });
        expect(await count(CHILD_TABLES.symbolChoice, a)).toBe(0);
        expect(await count(ACCOUNT_SYMBOL_DEFAULTS_TABLE, a)).toBe(0);
        expect(await count(CHILD_TABLES.symbolChoice, b)).toBe(2);
        expect(await count(ACCOUNT_SYMBOL_DEFAULTS_TABLE, b)).toBe(1);
      });

      it('deleting the login user row cascades to choices and defaults', async () => {
        const a = await newUser();
        const child = await newChild(a);
        await choices().saveChildChoice({
          accountId: a,
          childId: child,
          conceptId: CONCEPT,
          setId: SET,
          symbolId: 's1',
        });
        await choices().saveAccountDefault({
          accountId: a,
          conceptId: CONCEPT,
          setId: SET,
          symbolId: 's3',
        });
        await pool.query(`DELETE FROM ${AUTH_TABLES.user} WHERE id = $1`, [a]);
        expect(await count(CHILD_TABLES.symbolChoice, a)).toBe(0);
        expect(await count(ACCOUNT_SYMBOL_DEFAULTS_TABLE, a)).toBe(0);
      });

      it('export holds the choices per child and the account defaults, without internal IDs', async () => {
        const a = await newUser();
        const b = await newUser();
        const lukas = await newChild(a);
        const other = await newChild(b);
        await choices().saveChildChoice({
          accountId: a,
          childId: lukas,
          conceptId: CONCEPT,
          setId: SET,
          symbolId: 's1',
        });
        await choices().saveChildChoice({
          accountId: b,
          childId: other,
          conceptId: CONCEPT,
          setId: SET,
          symbolId: 'theirs',
        });
        await choices().saveAccountDefault({
          accountId: a,
          conceptId: CONCEPT,
          setId: SET,
          symbolId: 's3',
        });
        const data = await exportAccountAuthData(database(), a);
        expect(data?.children.map((c) => c.symbolChoices)).toEqual([
          [{ conceptId: CONCEPT, setId: SET, symbolId: 's1', chosenAt: expect.any(String) }],
        ]);
        expect(data?.symbolDefaults).toEqual([
          { conceptId: CONCEPT, setId: SET, symbolId: 's3', chosenAt: expect.any(String) },
        ]);
        const json = JSON.stringify(data);
        expect(json).not.toContain(lukas);
        expect(json).not.toContain('theirs');
      });
    });
  });
} else {
  describe.skip('symbol choice tables (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}

/** Waits until an insert into the choices table waits on a row lock (at most 5 s). */
async function waitForLockedInsert(pool: pg.Pool) {
  for (let i = 0; i < 100; i++) {
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE '%INSERT INTO ${CHILD_TABLES.symbolChoice}%'`,
    );
    if ((rows[0]?.n ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('the insert never waited on the deleted child row');
}
