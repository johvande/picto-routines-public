// Symbol memory on the real PostgreSQL store of the API accounts module (S-10, PIC-03,
// PIC-06, ADR-0026, ADR-0029): set swaps through the concept layer for the child choice and
// the account default, and concurrent remember() with markAccountDefault. Runs when
// PICTO_DATABASE_URL is set (pnpm test:db, CI); skipped otherwise. The symbol library is the
// in-memory test set: only the choice store is under test here.
// The test lives here because the API cannot type-check the packages/retrieval source
// (S05-11); it imports the accounts module through its index.ts and the API migration
// runner by relative path, like packages/llm/src/opt-in-reader.integration.test.ts.
import { randomBytes } from 'node:crypto';
import { createTestSchema } from '@picto/symbols/testing/pg-test-db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from '../../../apps/api/src/db/migrate.js';
import {
  AUTH_TABLES,
  childProfileStore,
  symbolChoiceStore,
} from '../../../apps/api/src/modules/accounts/index.js';
import { createSymbolMemory, type SymbolMemoryService } from './memory.js';
import { memorySets, type MemorySets } from './testing/memory-sets.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];

if (databaseUrl) {
  describe('symbol memory on the PostgreSQL accounts store (database)', () => {
    let db: Awaited<ReturnType<typeof createTestSchema>>;
    let v: MemorySets;
    let memory: SymbolMemoryService;
    const database = () => ({ kind: 'postgres' as const, pool: db.pool });

    beforeAll(async () => {
      db = await createTestSchema(databaseUrl);
      const client = await db.pool.connect();
      try {
        await runMigrations(
          client,
          moduleMigrationSources().filter((s) => s.module === 'accounts'),
        );
      } finally {
        client.release();
      }
      v = await memorySets();
      memory = createSymbolMemory({ store: symbolChoiceStore(database()), symbols: v.library });
    });

    afterAll(async () => {
      await db.drop();
    });

    const newParent = async () => {
      const id = `u-${randomBytes(6).toString('hex')}`;
      await db.pool.query(
        `INSERT INTO ${AUTH_TABLES.user} (id, name, email, "emailVerified") VALUES ($1, '', $2, true)`,
        [id, `${id}@example.org`],
      );
      const children = childProfileStore(database());
      const child = (await children.create(id, { nickname: 'Lukas', ageBand: null })).id;
      const sibling = (await children.create(id, { nickname: 'Anna', ageBand: null })).id;
      return { accountId: id, child, sibling };
    };

    const ref = (set: { setId: string; setVersion: string }, symbolId: string) => ({
      ...set,
      symbolId,
    });

    const levels = [
      {
        level: 'child' as const,
        choose: (p: { accountId: string; child: string }, symbol: ReturnType<typeof ref>) =>
          memory.remember({
            accountId: p.accountId,
            childId: p.child,
            conceptId: v.concept,
            symbol,
          }),
        reader: (p: { child: string; sibling: string }) => p.child,
      },
      {
        level: 'account' as const,
        choose: (p: { accountId: string }, symbol: ReturnType<typeof ref>) =>
          memory.setAccountDefault({ accountId: p.accountId, conceptId: v.concept, symbol }),
        reader: (p: { child: string; sibling: string }) => p.sibling,
      },
    ];

    describe.each(levels)('set swap, $level level', ({ level, choose, reader }) => {
      const find = (
        p: { accountId: string; child: string; sibling: string },
        set: { setId: string; setVersion: string },
      ) => memory.lookup({ accountId: p.accountId, childId: reader(p), conceptId: v.concept, set });

      it('a choice made in set A answers in set B through the single mapped symbol', async () => {
        const p = await newParent();
        await choose(p, ref(v.v1, v.dropped));
        expect(await find(p, v.swapSingle)).toEqual({
          symbol: { kind: 'set', ...ref(v.swapSingle, v.single) },
          source: level,
        });
      });

      it('falls through with several or no mapped symbols in set B', async () => {
        const p = await newParent();
        await choose(p, ref(v.v1, v.dropped));
        expect(await find(p, v.swapSeveral)).toBeUndefined();
        expect(await find(p, v.swapNone)).toBeUndefined();
      });

      it('swapping back to set A uses the stored symbol again', async () => {
        const p = await newParent();
        await choose(p, ref(v.v1, v.dropped));
        await find(p, v.swapSingle);
        expect(await find(p, v.v1)).toEqual({
          symbol: { kind: 'set', ...ref(v.v1, v.dropped) },
          source: level,
        });
      });
    });

    it('remember() in a new set replaces the row for that concept', async () => {
      const p = await newParent();
      const base = { accountId: p.accountId, childId: p.child, conceptId: v.concept };
      await memory.remember({ ...base, symbol: ref(v.v1, v.dropped), markAccountDefault: true });
      await memory.remember({
        ...base,
        symbol: ref(v.swapSeveral, `b-${v.kept}`),
        markAccountDefault: true,
      });
      const rows = await db.pool.query(
        `SELECT 'child' AS level, set_id, symbol_id FROM child_symbol_choices WHERE account_id = $1
         UNION ALL
         SELECT 'account', set_id, symbol_id FROM account_symbol_defaults WHERE account_id = $1
         ORDER BY 1`,
        [p.accountId],
      );
      expect(rows.rows).toEqual([
        { level: 'account', set_id: v.swapSeveral.setId, symbol_id: `b-${v.kept}` },
        { level: 'child', set_id: v.swapSeveral.setId, symbol_id: `b-${v.kept}` },
      ]);
    });

    it('two parallel remember() calls with markAccountDefault leave the child row and the default on the same symbol', async () => {
      const p = await newParent();
      const base = { accountId: p.accountId, childId: p.child, conceptId: v.concept };
      for (let round = 0; round < 20; round++) {
        await Promise.all(
          [v.kept, v.dropped].map((symbolId) =>
            memory.remember({ ...base, symbol: ref(v.v1, symbolId), markAccountDefault: true }),
          ),
        );
        const { rows } = await db.pool.query(
          `SELECT c.symbol_id AS child, d.symbol_id AS account
             FROM child_symbol_choices c
             JOIN account_symbol_defaults d
               ON d.account_id = c.account_id AND d.concept_id = c.concept_id
            WHERE c.child_id = $1`,
          [p.child],
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]?.['child']).toBe(rows[0]?.['account']);
      }
    });
  });
} else {
  describe.skip('symbol memory on the PostgreSQL accounts store: PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
