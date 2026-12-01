// Child profiles and consents against PostgreSQL (S-20, DM-01, DM-04, PRV-02): the tables
// hold only what the ADRs allow, the checks refuse anything else, account-owned tables
// carry a nullable workspace_id, and account deletion and export include the child data.
// Runs when PICTO_DATABASE_URL is set (pnpm test:db, CI); skipped otherwise.
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import {
  AUTH_TABLES,
  CHILD_CONSENT_WORDING_VERSION,
  CHILD_TABLES,
  childProfileStore,
  deleteAccount,
  deleteAccountAuthData,
  exportAccountAuthData,
} from './index.js';
import { NO_ACCOUNT_FILES } from './test-support/no-files.js';

const databaseUrl = process.env['PICTO_DATABASE_URL'];

if (databaseUrl) {
  describe('child profile tables (database)', () => {
    const schema = `children_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;
    const store = () => childProfileStore({ kind: 'postgres', pool });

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
      // The schema is dropped by the global teardown (vitest.db-teardown.ts, S10-7).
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

    const columns = async (table: string) =>
      (
        await pool.query(
          `SELECT column_name, data_type, is_nullable FROM information_schema.columns
           WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
          [schema, table],
        )
      ).rows.map((r) => [r.column_name, r.data_type, r.is_nullable]);

    it('child_profiles holds the nickname and optional age band only (DM-04)', async () => {
      expect(await columns(CHILD_TABLES.profile)).toEqual([
        ['id', 'uuid', 'NO'],
        ['account_id', 'text', 'NO'],
        ['workspace_id', 'uuid', 'YES'],
        ['nickname', 'text', 'NO'],
        ['age_band', 'text', 'YES'],
        ['created_at', 'timestamp with time zone', 'NO'],
      ]);
    });

    it('child_consents holds the wording version and the time only (PRV-02)', async () => {
      expect(await columns(CHILD_TABLES.consent)).toEqual([
        ['id', 'uuid', 'NO'],
        ['child_id', 'uuid', 'NO'],
        ['account_id', 'text', 'NO'],
        ['workspace_id', 'uuid', 'YES'],
        ['wording_version', 'text', 'NO'],
        ['given_at', 'timestamp with time zone', 'NO'],
        ['locale', 'text', 'NO'],
      ]);
    });

    it('every account-owned table has a nullable workspace_id (DM-01)', async () => {
      const { rows } = await pool.query(
        `SELECT o.table_name, w.data_type, w.is_nullable
           FROM information_schema.columns o
           LEFT JOIN information_schema.columns w
             ON w.table_schema = o.table_schema AND w.table_name = o.table_name
            AND w.column_name = 'workspace_id'
          WHERE o.table_schema = $1 AND o.column_name = 'account_id'
          ORDER BY o.table_name`,
        [schema],
      );
      expect(rows).toEqual([
        // Bring-your-own AI key (ADR-0089).
        { table_name: 'account_ai_keys', data_type: 'uuid', is_nullable: 'YES' },
        // Inactivity warnings (SEC-6).
        { table_name: 'account_inactivity_warnings', data_type: 'uuid', is_nullable: 'YES' },
        // Opt-in consent records (S-21).
        { table_name: 'account_opt_ins', data_type: 'uuid', is_nullable: 'YES' },
        // Account default symbols (S-10).
        { table_name: 'account_symbol_defaults', data_type: 'uuid', is_nullable: 'YES' },
        { table_name: CHILD_TABLES.consent, data_type: 'uuid', is_nullable: 'YES' },
        // Parent photos (S-26).
        { table_name: 'child_photos', data_type: 'uuid', is_nullable: 'YES' },
        { table_name: CHILD_TABLES.profile, data_type: 'uuid', is_nullable: 'YES' },
        // Symbol choices per child (S-10).
        { table_name: CHILD_TABLES.symbolChoice, data_type: 'uuid', is_nullable: 'YES' },
        // Stored PDFs (S-25).
        { table_name: CHILD_TABLES.pdf, data_type: 'uuid', is_nullable: 'YES' },
        // Named snapshots of routine versions (S-29).
        { table_name: CHILD_TABLES.routineSnapshot, data_type: 'uuid', is_nullable: 'YES' },
        // Routine versions (S-23).
        { table_name: CHILD_TABLES.routineVersion, data_type: 'uuid', is_nullable: 'YES' },
      ]);
    });

    it.each([
      ['an empty nickname', '', null],
      ['a nickname with outer spaces', ' Lukas ', null],
      ['a nickname longer than 40 characters', 'L'.repeat(41), null],
      ['a nickname not in NFC', `Zoe${String.fromCodePoint(0x308)}`, null],
      ['a nickname with a control character', 'Lu\u0007kas', null],
      ['a nickname with a line separator', `Lu${String.fromCodePoint(0x2028)}kas`, null],
      ['an unknown age band', 'Lukas', '7'],
      ['a nickname with a right-to-left override', 'Lu\u202Ekas', null],
      ['a nickname with a leading isolate', '\u2066Lukas', null],
      ['a zero-width space as nickname', '\u200B', null],
      ['a nickname with a zero-width joiner', 'Lu\u200Dkas', null],
      ['a nickname with a leading no-break space', '\u00A0Lukas', null],
      ['a nickname with a trailing no-break space', 'Lukas\u00A0', null],
      ['a nickname with a leading ideographic space', '\u3000Lukas', null],
      ['a nickname with a trailing byte order mark', 'Lukas\uFEFF', null],
    ])('refuses %s (fail closed)', async (_label, nickname, ageBand) => {
      const account = await newUser();
      await expect(
        pool.query(
          `INSERT INTO ${CHILD_TABLES.profile} (account_id, nickname, age_band) VALUES ($1, $2, $3)`,
          [account, nickname, ageBand],
        ),
      ).rejects.toThrow(/check constraint/);
    });

    const insertNickname = async (nickname: string) =>
      pool.query(`INSERT INTO ${CHILD_TABLES.profile} (account_id, nickname) VALUES ($1, $2)`, [
        await newUser(),
        nickname,
      ]);

    it('refuses every format character (\\p{Cf}) the API refuses', async () => {
      const format: string[] = [];
      for (let cp = 0; cp < 0x110000; cp += 1) {
        const ch = String.fromCodePoint(cp);
        if (/\p{Cf}/u.test(ch)) format.push(ch);
      }
      const accepted: string[] = [];
      for (const ch of format) {
        await insertNickname(`Lu${ch}kas`).then(
          () => accepted.push(ch.codePointAt(0)?.toString(16) ?? ''),
          () => undefined,
        );
      }
      expect(format.length).toBeGreaterThan(100);
      expect(accepted).toEqual([]);
    });

    const refused = (nickname: string) =>
      insertNickname(nickname).then(
        () => false,
        () => true,
      );

    it('refuses, at either end, every character String.prototype.trim removes', async () => {
      const trimmed: string[] = [];
      for (let cp = 0; cp < 0x10000; cp += 1) {
        const ch = String.fromCharCode(cp);
        if (`${ch}L${ch}`.trim() === 'L') trimmed.push(ch);
      }
      // U+0009 to U+000D, space, U+00A0, U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F,
      // U+205F, U+3000 and U+FEFF.
      expect(trimmed).toHaveLength(25);
      const accepted: string[] = [];
      for (const ch of trimmed) {
        for (const nickname of [`${ch}Lukas`, `Lukas${ch}`]) {
          if (!(await refused(nickname))) accepted.push(JSON.stringify(nickname));
        }
      }
      expect(accepted).toEqual([]);
    });

    it.each([
      ['a middle dot', '·'],
      ['a Braille blank', '⠀'],
      ['a Hangul filler', 'ㅤ'],
      ['a full stop', '.'],
    ])('accepts %s at the start, which trim keeps', async (_label, ch) => {
      expect(await refused(`${ch}Lukas`)).toBe(false);
    });

    it.each(['Ζωή', 'Лукас', 'Zoë'])('accepts the nickname %s', async (nickname) => {
      await insertNickname(nickname);
    });

    it('accepts a 40-character nickname with any script and an allowed age band', async () => {
      const account = await newUser();
      await pool.query(
        `INSERT INTO ${CHILD_TABLES.profile} (account_id, nickname, age_band) VALUES ($1, $2, '6-8')`,
        [account, `Ζωή ${'é'.repeat(36)}`],
      );
    });

    it('refuses a consent for a child of another account', async () => {
      const a = await newUser();
      const b = await newUser();
      const child = await store().create(a, { nickname: 'Lukas', ageBand: null });
      await expect(
        pool.query(
          `INSERT INTO ${CHILD_TABLES.consent} (child_id, account_id, wording_version, locale)
           VALUES ($1, $2, 'v', 'nl')`,
          [child.id, b],
        ),
      ).rejects.toThrow(/foreign key/);
    });

    describe('store', () => {
      it('creates, lists and gets children of one parent only', async () => {
        const a = await newUser();
        const b = await newUser();
        const lukas = await store().create(a, { nickname: 'Lukas', ageBand: '6-8' });
        await store().create(a, { nickname: 'Anna', ageBand: null });
        await store().create(b, { nickname: 'Other', ageBand: null });
        expect(lukas).toEqual({
          id: expect.stringMatching(/^[0-9a-f-]{36}$/),
          nickname: 'Lukas',
          ageBand: '6-8',
          createdAt: expect.any(Date),
          consentGiven: false,
        });
        expect((await store().list(a)).map((c) => c.nickname)).toEqual(['Lukas', 'Anna']);
        expect(await store().get(a, lukas.id)).toEqual(lukas);
        expect(await store().get(b, lukas.id)).toBeNull();
        expect(await store().get(a, 'not-a-uuid')).toBeNull();
        expect(await store().get(a, randomUUID())).toBeNull();
      });

      it('records consent with time, wording version and locale, once per version', async () => {
        const a = await newUser();
        const child = await store().create(a, { nickname: 'Lukas', ageBand: null });
        const v = CHILD_CONSENT_WORDING_VERSION;
        const first = await store().recordConsent(a, child.id, v, 'en');
        // Giving it again keeps the first record, including the language then shown.
        const again = await store().recordConsent(a, child.id, v, 'nl');
        expect(first).toEqual({ wordingVersion: v, locale: 'en', givenAt: expect.any(Date) });
        expect(again).toEqual(first);
        expect((await store().get(a, child.id))?.consentGiven).toBe(true);
        const { rows } = await pool.query(
          `SELECT wording_version, locale, account_id FROM ${CHILD_TABLES.consent}
           WHERE child_id = $1`,
          [child.id],
        );
        expect(rows).toEqual([{ wording_version: v, locale: 'en', account_id: a }]);
      });

      it.each([['de'], ['nl-BE'], ['']])('refuses the consent locale %j', async (locale) => {
        const a = await newUser();
        const child = await store().create(a, { nickname: 'Lukas', ageBand: null });
        await expect(
          pool.query(
            `INSERT INTO ${CHILD_TABLES.consent} (child_id, account_id, wording_version, locale)
             VALUES ($1, $2, 'v', $3)`,
            [child.id, a, locale],
          ),
        ).rejects.toThrow(/check constraint/);
      });

      it('does not count a consent to older wording', async () => {
        const a = await newUser();
        const child = await store().create(a, { nickname: 'Lukas', ageBand: null });
        await store().recordConsent(a, child.id, 'child-consent-draft-0', 'nl');
        expect((await store().get(a, child.id))?.consentGiven).toBe(false);
      });

      it("refuses consent for another parent's child", async () => {
        const a = await newUser();
        const b = await newUser();
        const child = await store().create(a, { nickname: 'Lukas', ageBand: null });
        expect(
          await store().recordConsent(b, child.id, CHILD_CONSENT_WORDING_VERSION, 'nl'),
        ).toBeNull();
        expect((await store().get(a, child.id))?.consentGiven).toBe(false);
      });

      it('removes a child with its consents, only for its own parent', async () => {
        const a = await newUser();
        const b = await newUser();
        const child = await store().create(a, { nickname: 'Lukas', ageBand: null });
        await store().recordConsent(a, child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
        expect(await store().remove(b, child.id)).toBe(false);
        expect(await store().remove(a, child.id)).toBe(true);
        expect(await store().get(a, child.id)).toBeNull();
        const { rows } = await pool.query(
          `SELECT count(*)::int AS n FROM ${CHILD_TABLES.consent} WHERE child_id = $1`,
          [child.id],
        );
        expect(rows[0]?.n).toBe(0);
      });
    });

    describe('account deletion and export', () => {
      const childRows = async (account: string) => {
        const { rows } = await pool.query(
          `SELECT (SELECT count(*)::int FROM ${CHILD_TABLES.profile} WHERE account_id = $1) AS profiles,
                  (SELECT count(*)::int FROM ${CHILD_TABLES.consent} WHERE account_id = $1) AS consents`,
          [account],
        );
        return rows[0];
      };

      it('deleteAccount removes child profiles and consents with the login data', async () => {
        const a = await newUser();
        const b = await newUser();
        for (const account of [a, b]) {
          const child = await store().create(account, { nickname: 'Lukas', ageBand: null });
          await store().create(account, { nickname: 'Anna', ageBand: '3-5' });
          await store().recordConsent(account, child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
        }
        expect(await deleteAccount(pool, a, NO_ACCOUNT_FILES)).toMatchObject({
          users: 1,
          childProfiles: 2,
          childConsents: 1,
        });
        expect(await childRows(a)).toEqual({ profiles: 0, consents: 0 });
        expect(await childRows(b)).toEqual({ profiles: 2, consents: 1 });
      });

      it('a rolled back deletion keeps the child data', async () => {
        const a = await newUser();
        await store().create(a, { nickname: 'Lukas', ageBand: null });
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await deleteAccountAuthData(client, a);
          await client.query('ROLLBACK');
        } finally {
          client.release();
        }
        expect(await childRows(a)).toEqual({ profiles: 1, consents: 0 });
      });

      it('export includes children and consents without internal IDs', async () => {
        const a = await newUser();
        const lukas = await store().create(a, { nickname: 'Lukas', ageBand: '6-8' });
        await store().create(a, { nickname: 'Anna', ageBand: null });
        await store().recordConsent(a, lukas.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
        const data = await exportAccountAuthData({ kind: 'postgres', pool }, a);
        expect(data?.children).toEqual([
          {
            nickname: 'Lukas',
            ageBand: '6-8',
            createdAt: expect.any(String),
            consents: [
              {
                wordingVersion: CHILD_CONSENT_WORDING_VERSION,
                locale: 'nl',
                givenAt: expect.any(String),
              },
            ],
            symbolChoices: [],
            routines: [],
            photos: [],
            pdfs: [],
          },
          {
            nickname: 'Anna',
            ageBand: null,
            createdAt: expect.any(String),
            consents: [],
            symbolChoices: [],
            routines: [],
            photos: [],
            pdfs: [],
          },
        ]);
        const json = JSON.stringify(data);
        expect(json).not.toContain(lukas.id);
      });
    });
  });
} else {
  describe.skip('child profile tables (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
