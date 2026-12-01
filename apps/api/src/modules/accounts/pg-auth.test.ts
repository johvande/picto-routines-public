// The accounts tables against PostgreSQL: the migration matches what Better Auth 1.7.14
// expects, the login flow stores what ADR-0083 allows, and account deletion is complete.
// Runs when PICTO_DATABASE_URL is set (pnpm test:db, CI); skipped otherwise.
import { randomBytes } from 'node:crypto';
import { getMigrations } from 'better-auth/db/migration';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import { buildApp } from '../../app.js';
import { moduleMigrationSources, runMigrations } from '../../db/migrate.js';
import { createAuth } from './better-auth.js';
import {
  AUTH_TABLES,
  DevMailbox,
  changeAccountEmail,
  createAccounts,
  deleteAccount,
  deleteAccountAuthData,
  exportAccountAuthData,
} from './index.js';
import { NO_ACCOUNT_FILES } from './test-support/no-files.js';

// Test-only value, not a secret.
const TEST_ONLY_AUTH_SECRET = 'test-only-auth-secret-not-for-any-real-deployment';
const PUBLIC_URL = 'http://localhost:5173';

// Columns as Better Auth 1.7.14 generates them for PostgreSQL (getMigrations, 31 Oct 2026),
// with our model names and the two additional user fields. [name, data type, nullable]
const EXPECTED_COLUMNS: Record<string, [string, string, 'YES' | 'NO'][]> = {
  [AUTH_TABLES.user]: [
    ['id', 'text', 'NO'],
    ['name', 'text', 'NO'],
    ['email', 'text', 'NO'],
    ['emailVerified', 'boolean', 'NO'],
    ['image', 'text', 'YES'],
    ['createdAt', 'timestamp with time zone', 'NO'],
    ['updatedAt', 'timestamp with time zone', 'NO'],
    ['locale', 'text', 'YES'],
    ['lastLoginAt', 'timestamp with time zone', 'YES'],
  ],
  [AUTH_TABLES.session]: [
    ['id', 'text', 'NO'],
    ['expiresAt', 'timestamp with time zone', 'NO'],
    ['token', 'text', 'NO'],
    ['createdAt', 'timestamp with time zone', 'NO'],
    ['updatedAt', 'timestamp with time zone', 'NO'],
    ['ipAddress', 'text', 'YES'],
    ['userAgent', 'text', 'YES'],
    ['userId', 'text', 'NO'],
  ],
  [AUTH_TABLES.account]: [
    ['id', 'text', 'NO'],
    ['accountId', 'text', 'NO'],
    ['providerId', 'text', 'NO'],
    ['userId', 'text', 'NO'],
    ['accessToken', 'text', 'YES'],
    ['refreshToken', 'text', 'YES'],
    ['idToken', 'text', 'YES'],
    ['accessTokenExpiresAt', 'timestamp with time zone', 'YES'],
    ['refreshTokenExpiresAt', 'timestamp with time zone', 'YES'],
    ['scope', 'text', 'YES'],
    ['password', 'text', 'YES'],
    ['createdAt', 'timestamp with time zone', 'NO'],
    ['updatedAt', 'timestamp with time zone', 'NO'],
  ],
  [AUTH_TABLES.verification]: [
    ['id', 'text', 'NO'],
    ['identifier', 'text', 'NO'],
    ['value', 'text', 'NO'],
    ['expiresAt', 'timestamp with time zone', 'NO'],
    ['createdAt', 'timestamp with time zone', 'NO'],
    ['updatedAt', 'timestamp with time zone', 'NO'],
  ],
  [AUTH_TABLES.passkey]: [
    ['id', 'text', 'NO'],
    ['name', 'text', 'YES'],
    ['publicKey', 'text', 'NO'],
    ['userId', 'text', 'NO'],
    ['credentialID', 'text', 'NO'],
    ['counter', 'integer', 'NO'],
    ['deviceType', 'text', 'NO'],
    ['backedUp', 'boolean', 'NO'],
    ['transports', 'text', 'YES'],
    ['createdAt', 'timestamp with time zone', 'YES'],
    ['aaguid', 'text', 'YES'],
  ],
};

const databaseUrl = process.env['PICTO_DATABASE_URL'];

if (databaseUrl) {
  describe('accounts tables (database)', () => {
    const schema = `accounts_test_${randomBytes(6).toString('hex')}`;
    let pool: pg.Pool;
    const mailbox = new DevMailbox({ log: () => {} });
    const logs: string[] = [];
    const options = () => ({
      database: { kind: 'postgres' as const, pool },
      secret: TEST_ONLY_AUTH_SECRET,
      publicUrl: PUBLIC_URL,
      emailSender: mailbox,
      log: (l: string) => logs.push(l),
    });

    beforeAll(async () => {
      pool = new pg.Pool({
        connectionString: databaseUrl,
        options: `-c search_path=${schema}`,
        max: 4,
      });
      await pool.query(`CREATE SCHEMA ${schema}`);
      const client = await pool.connect();
      try {
        const accounts = moduleMigrationSources().filter((s) => s.module === 'accounts');
        expect(accounts).toHaveLength(1);
        await runMigrations(client, accounts);
      } finally {
        client.release();
      }
    });

    afterAll(async () => {
      // The schema is dropped by the global teardown (vitest.db-teardown.ts, S10-7).
      await pool.end();
    });

    const count = async (table: string, where = 'true', values: unknown[] = []) =>
      Number(
        (await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`, values)).rows[0]
          ?.n,
      );

    const tokenOf = (url: string) =>
      new URLSearchParams(new URL(url).hash.slice(1)).get('token') ?? '';

    const requestLink = (app: ReturnType<typeof buildApp>, email: string, ip: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/auth/sign-in/magic-link',
        remoteAddress: ip,
        headers: { origin: PUBLIC_URL },
        payload: { email },
      });

    const verifyToken = (app: ReturnType<typeof buildApp>, token: string, ip: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/auth/magic-link/verify',
        remoteAddress: ip,
        headers: { origin: PUBLIC_URL, 'user-agent': 'Mozilla/5.0 Test' },
        payload: { token },
      });

    /** Magic link login; returns the user ID and the session cookie header. */
    async function logInWithCookie(app: ReturnType<typeof buildApp>, email: string, ip: string) {
      expect((await requestLink(app, email, ip)).statusCode).toBe(200);
      const message = mailbox.messages().at(-1);
      const res = await verifyToken(app, tokenOf(message?.url ?? ''), ip);
      expect(res.statusCode).toBe(200);
      const { rows } = await pool.query(`SELECT id FROM ${AUTH_TABLES.user} WHERE email = $1`, [
        message?.to.toLowerCase(),
      ]);
      const cookies = [res.headers['set-cookie']].flat().filter((c): c is string => !!c);
      return {
        userId: String(rows[0]?.id),
        cookie: cookies.map((c) => c.split(';')[0]).join('; '),
      };
    }

    const logIn = async (app: ReturnType<typeof buildApp>, email: string, ip: string) =>
      (await logInWithCookie(app, email, ip)).userId;

    it('has exactly the columns Better Auth 1.7.14 uses', async () => {
      for (const [table, expected] of Object.entries(EXPECTED_COLUMNS)) {
        const { rows } = await pool.query(
          `SELECT column_name, data_type, is_nullable FROM information_schema.columns
           WHERE table_schema = $1 AND table_name = $2 ORDER BY ordinal_position`,
          [schema, table],
        );
        expect(
          rows.map((r) => [r.column_name, r.data_type, r.is_nullable]),
          table,
        ).toEqual(expected);
      }
    });

    it('needs no migration by Better Auth itself', async () => {
      const auth = createAuth(options());
      const { toBeCreated, toBeAdded } = await getMigrations(auth.options);
      expect(toBeCreated).toEqual([]);
      expect(toBeAdded).toEqual([]);
    });

    it('stores a logged-in parent with only the allowed fields', async () => {
      const app = buildApp({ accounts: createAccounts(options()) });
      await app.ready();
      const email = 'db-ouder@example.org';
      // A pending link: only a hash of the token is stored.
      await app.inject({
        method: 'POST',
        url: '/v1/auth/sign-in/magic-link',
        remoteAddress: '10.9.0.1',
        headers: { origin: PUBLIC_URL },
        payload: { email },
      });
      const token = tokenOf(mailbox.latestFor(email)?.url ?? '');
      expect(token).not.toBe('');
      const pending = await pool.query(`SELECT identifier, value FROM ${AUTH_TABLES.verification}`);
      expect(pending.rows).toHaveLength(1);
      expect(JSON.stringify(pending.rows)).not.toContain(token);

      // A GET on the old check path (a mail prefetcher) neither logs in nor burns the token.
      const prefetch = await app.inject({
        method: 'GET',
        url: `/v1/auth/magic-link/verify?token=${token}&callbackURL=%2F`,
        remoteAddress: '10.9.0.1',
      });
      expect(prefetch.statusCode).toBe(404);
      expect(await count(AUTH_TABLES.session)).toBe(0);
      expect(await count(AUTH_TABLES.verification)).toBe(1);

      // Use exactly that link, by POST.
      const verified = await verifyToken(app, token, '10.9.0.1');
      expect(verified.statusCode).toBe(200);
      // Single use.
      expect((await verifyToken(app, token, '10.9.0.1')).statusCode).toBe(400);
      const userId = String(
        (await pool.query(`SELECT id FROM ${AUTH_TABLES.user} WHERE email = $1`, [email])).rows[0]
          ?.id,
      );
      const user = (await pool.query(`SELECT * FROM ${AUTH_TABLES.user} WHERE id = $1`, [userId]))
        .rows[0];
      expect(user).toMatchObject({ email, name: '', emailVerified: true, locale: 'nl-BE' });
      expect(user.image).toBeNull();
      expect(user.lastLoginAt).toBeInstanceOf(Date);

      const sessions = (
        await pool.query(`SELECT * FROM ${AUTH_TABLES.session} WHERE "userId" = $1`, [userId])
      ).rows;
      expect(sessions).toHaveLength(1);
      expect(sessions[0].ipAddress).toBeNull();
      expect(sessions[0].userAgent).toBeNull();
      expect(sessions[0].expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 24 * 3600 * 1000);
      // No password or provider accounts.
      expect(await count(AUTH_TABLES.account)).toBe(0);
      // The used link is gone.
      expect(await count(AUTH_TABLES.verification, `value LIKE '%"magic-link"%'`)).toBe(0);
    });

    describe('with a fake clock', () => {
      afterEach(() => {
        vi.useRealTimers();
      });

      it('purges an unused link 15 minutes later, on the next link request', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const start = new Date('2026-11-02T08:00:00Z').getTime();
        vi.setSystemTime(start);
        const app = buildApp({ accounts: createAccounts(options()) });
        await app.ready();
        const pendingFor = (email: string) =>
          count(AUTH_TABLES.verification, `value::jsonb->>'email' = $1`, [email]);
        await requestLink(app, 'pg-never-used@example.org', '10.9.2.1');
        expect(await pendingFor('pg-never-used@example.org')).toBe(1);

        vi.setSystemTime(start + 14 * 60 * 1000);
        await requestLink(app, 'pg-still-valid@example.org', '10.9.2.2');
        expect(await pendingFor('pg-never-used@example.org')).toBe(1);

        vi.setSystemTime(start + 15 * 60 * 1000 + 1000);
        await requestLink(app, 'pg-someone-else@example.org', '10.9.2.3');
        expect(await pendingFor('pg-never-used@example.org')).toBe(0);
        expect(await pendingFor('pg-still-valid@example.org')).toBe(1);
        expect(await pendingFor('pg-someone-else@example.org')).toBe(1);
        expect(await count(AUTH_TABLES.verification, `"expiresAt" < $1`, [new Date()])).toBe(0);
      });

      it('keeps IP address and user agent null after a sliding session refresh', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const start = new Date('2026-11-02T08:00:00Z').getTime();
        vi.setSystemTime(start);
        const app = buildApp({ accounts: createAccounts(options()) });
        await app.ready();
        const { userId, cookie } = await logInWithCookie(app, 'pg-refresh@example.org', '10.9.2.4');
        vi.setSystemTime(start + 2 * 24 * 3600 * 1000);
        const res = await app.inject({
          method: 'GET',
          url: '/v1/auth/me',
          remoteAddress: '10.9.2.4',
          headers: {
            cookie,
            'user-agent': 'Mozilla/5.0 Refresh',
            'x-forwarded-for': '203.0.113.10',
          },
        });
        expect(res.statusCode).toBe(200);
        const [session] = (
          await pool.query(`SELECT * FROM ${AUTH_TABLES.session} WHERE "userId" = $1`, [userId])
        ).rows;
        expect(session.expiresAt.getTime()).toBe(start + 32 * 24 * 3600 * 1000);
        expect(session.ipAddress).toBeNull();
        expect(session.userAgent).toBeNull();
      });
    });

    it('maps user@bücher.de and user@xn--bcher-kva.de to one account', async () => {
      const app = buildApp({ accounts: createAccounts(options()) });
      await app.ready();
      const a = await logIn(app, 'pg-user@bücher.de', '10.9.3.1');
      const b = await logIn(app, 'pg-user@xn--bcher-kva.de', '10.9.3.1');
      expect(a).toBe(b);
      expect(await count(AUTH_TABLES.user, `email LIKE 'pg-user@%'`)).toBe(1);
      expect(
        (await pool.query(`SELECT email FROM ${AUTH_TABLES.user} WHERE id = $1`, [a])).rows[0]
          ?.email,
      ).toBe('pg-user@xn--bcher-kva.de');
    });

    describe('export of the login data', () => {
      it('returns the account record and passkey metadata, never keys or tokens', async () => {
        // A pinned clock whose timestamps all contain 41, so a number that also appears in the
        // export's ISO times cannot stand in for the passkey counter (S-33 review of #77).
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-11-02T14:41:41.041Z'));
        onTestFinished(() => {
          vi.useRealTimers();
        });
        const app = buildApp({ accounts: createAccounts(options()) });
        await app.ready();
        const email = 'pg-export@example.org';
        const userId = await logIn(app, email, '10.9.4.1');
        await pool.query(
          `INSERT INTO ${AUTH_TABLES.passkey}
            (id, name, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp", "createdAt", aaguid)
           VALUES ($1, 'Telefoon', 'pk-secret-public-key', $2, 'cred-secret-id', 987654, 'multiDevice', true, $3, 'aaguid-x')`,
          [`pk-${userId}`, userId, new Date('2026-11-03T10:00:00Z')],
        );
        await requestLink(app, email, '10.9.4.2');
        const linkToken = tokenOf(mailbox.latestFor(email)?.url ?? '');
        const { rows: tokens } = await pool.query(
          `SELECT token FROM ${AUTH_TABLES.session} WHERE "userId" = $1`,
          [userId],
        );
        const { rows: links } = await pool.query(
          `SELECT identifier FROM ${AUTH_TABLES.verification}`,
        );

        const data = await exportAccountAuthData({ kind: 'postgres', pool }, userId);
        expect(data).toEqual({
          email,
          emailVerified: true,
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
          lastLoginAt: expect.any(String),
          language: 'nl-BE',
          passkeys: [
            {
              name: 'Telefoon',
              createdAt: '2026-11-03T10:00:00.000Z',
              deviceType: 'multiDevice',
              backedUp: true,
            },
          ],
          // Child data, opt-ins and symbol choices have their own tests (pg-children,
          // pg-opt-ins, pg-symbol-choices).
          children: [],
          optIns: [],
          symbolDefaults: [],
        });
        const json = JSON.stringify(data);
        for (const secret of [
          'pk-secret-public-key',
          'cred-secret-id',
          '987654',
          'aaguid-x',
          `pk-${userId}`,
          userId,
          linkToken,
          ...tokens.map((t) => String(t.token)),
          ...links.map((l) => String(l.identifier)),
        ]) {
          expect(json).not.toContain(secret);
        }
        expect(await exportAccountAuthData({ kind: 'postgres', pool }, 'no-such-user')).toBeNull();
      });
    });

    describe('support email change (A7)', () => {
      it('revokes sessions, drops pending links for both addresses and updates the email', async () => {
        const app = buildApp({ accounts: createAccounts(options()) });
        await app.ready();
        const userId = await logIn(app, 'pg-oud@example.org', '10.9.5.1');
        await logIn(app, 'pg-oud@example.org', '10.9.5.1');
        const other = await logIn(app, 'pg-andere@example.org', '10.9.5.2');
        await requestLink(app, 'PG-OUD@example.org', '10.9.5.3');
        await requestLink(app, 'pg-nieuw@bücher.de', '10.9.5.4');
        await requestLink(app, 'pg-andere@example.org', '10.9.5.5');

        const result = await changeAccountEmail(
          { kind: 'postgres', pool },
          userId,
          'PG-Nieuw@bücher.de',
        );
        expect(result).toEqual({
          email: 'pg-nieuw@xn--bcher-kva.de',
          sessionsRevoked: 2,
          pendingLinksDeleted: 2,
        });
        const links = (email: string) =>
          count(AUTH_TABLES.verification, `lower(value::jsonb->>'email') = $1`, [email]);
        expect(await count(AUTH_TABLES.session, '"userId" = $1', [userId])).toBe(0);
        expect(await links('pg-oud@example.org')).toBe(0);
        expect(await links('pg-nieuw@xn--bcher-kva.de')).toBe(0);
        // The other parent keeps everything.
        expect(await count(AUTH_TABLES.session, '"userId" = $1', [other])).toBe(1);
        expect(await links('pg-andere@example.org')).toBe(1);
        // The new address logs in to the same account.
        expect(await logIn(app, 'pg-nieuw@xn--bcher-kva.de', '10.9.5.6')).toBe(userId);
      });

      it('refuses an address of another account and changes nothing', async () => {
        const app = buildApp({ accounts: createAccounts(options()) });
        await app.ready();
        const a = await logIn(app, 'pg-a@example.org', '10.9.6.1');
        await logIn(app, 'pg-b@example.org', '10.9.6.2');
        await requestLink(app, 'pg-a@example.org', '10.9.6.3');
        await expect(
          changeAccountEmail({ kind: 'postgres', pool }, a, 'PG-B@example.org'),
        ).rejects.toMatchObject({ code: 'email-in-use' });
        expect(await count(AUTH_TABLES.session, '"userId" = $1', [a])).toBe(1);
        expect(
          await count(AUTH_TABLES.verification, `value::jsonb->>'email' = 'pg-a@example.org'`),
        ).toBe(1);
        expect(await count(AUTH_TABLES.user, `id = $1 AND email = 'pg-a@example.org'`, [a])).toBe(
          1,
        );
      });

      it('refuses an unknown user', async () => {
        await expect(
          changeAccountEmail({ kind: 'postgres', pool }, 'no-such-user', 'x@example.org'),
        ).rejects.toMatchObject({ code: 'account-not-found' });
      });
    });

    it('refuses to store an IP address, user agent, name or password (fail closed)', async () => {
      const id = `u-${randomBytes(4).toString('hex')}`;
      await expect(
        pool.query(
          `INSERT INTO ${AUTH_TABLES.user} (id, name, email, "emailVerified") VALUES ($1, 'Lukas', $2, true)`,
          [id, `${id}@example.org`],
        ),
      ).rejects.toThrow(/check constraint/);
      await pool.query(
        `INSERT INTO ${AUTH_TABLES.user} (id, name, email, "emailVerified") VALUES ($1, '', $2, true)`,
        [id, `${id}@example.org`],
      );
      await expect(
        pool.query(
          `INSERT INTO ${AUTH_TABLES.session} (id, "expiresAt", token, "updatedAt", "ipAddress", "userId")
           VALUES ('s1', now(), 't1', now(), '203.0.113.9', $1)`,
          [id],
        ),
      ).rejects.toThrow(/check constraint/);
      await expect(
        pool.query(
          `INSERT INTO ${AUTH_TABLES.session} (id, "expiresAt", token, "updatedAt", "userAgent", "userId")
           VALUES ('s2', now(), 't2', now(), 'Mozilla', $1)`,
          [id],
        ),
      ).rejects.toThrow(/check constraint/);
      await expect(
        pool.query(
          `INSERT INTO ${AUTH_TABLES.account} (id, "accountId", "providerId", "userId", password, "updatedAt")
           VALUES ('a1', $1, 'credential', $1, 'hash', now())`,
          [id],
        ),
      ).rejects.toThrow(/check constraint/);
      await pool.query(`DELETE FROM ${AUTH_TABLES.user} WHERE id = $1`, [id]);
    });

    describe('account deletion (ADR-0083 point 7)', () => {
      async function seed(app: ReturnType<typeof buildApp>, email: string, ip: string) {
        const userId = await logIn(app, email, ip);
        await logIn(app, email, ip); // a second session
        await pool.query(
          `INSERT INTO ${AUTH_TABLES.passkey}
            (id, "publicKey", "userId", "credentialID", counter, "deviceType", "backedUp")
           VALUES ($1, 'pk', $2, $1, 0, 'singleDevice', false)`,
          [`pk-${userId}`, userId],
        );
        // A pending link (requested, not used) and a passkey registration challenge.
        await app.inject({
          method: 'POST',
          url: '/v1/auth/sign-in/magic-link',
          remoteAddress: ip,
          headers: { origin: PUBLIC_URL },
          payload: { email: email.toUpperCase() },
        });
        await pool.query(
          `INSERT INTO ${AUTH_TABLES.verification} (id, identifier, value, "expiresAt")
           VALUES ($1, $1, $2, now() + interval '5 minutes')`,
          [
            `ch-${userId}`,
            JSON.stringify({
              type: 'registration',
              expectedChallenge: 'c',
              userData: { id: userId },
            }),
          ],
        );
        return userId;
      }

      const owned = async (userId: string, email: string) => ({
        users: await count(AUTH_TABLES.user, 'id = $1', [userId]),
        sessions: await count(AUTH_TABLES.session, '"userId" = $1', [userId]),
        passkeys: await count(AUTH_TABLES.passkey, '"userId" = $1', [userId]),
        links: await count(AUTH_TABLES.verification, `lower(value::jsonb->>'email') = lower($1)`, [
          email,
        ]),
        challenges: await count(AUTH_TABLES.verification, `value::jsonb->'userData'->>'id' = $1`, [
          userId,
        ]),
      });

      it('removes user, sessions, passkeys, pending links and challenges, and nothing else', async () => {
        const app = buildApp({ accounts: createAccounts(options()) });
        await app.ready();
        const a = await seed(app, 'delete-me@example.org', '10.9.1.1');
        const b = await seed(app, 'keep-me@example.org', '10.9.1.2');
        expect(await owned(a, 'delete-me@example.org')).toEqual({
          users: 1,
          sessions: 2,
          passkeys: 1,
          links: 1,
          challenges: 1,
        });

        const deleted = await deleteAccount(pool, a, NO_ACCOUNT_FILES);
        expect(deleted).toEqual({
          users: 1,
          sessions: 2,
          passkeys: 1,
          accounts: 0,
          pendingLinks: 1,
          challenges: 1,
          optInRecords: 0,
          routineVersions: 0,
          routineSnapshots: 0,
          photos: 0,
          pdfs: 0,
          childProfiles: 0,
          childConsents: 0,
          childSymbolChoices: 0,
          accountSymbolDefaults: 0,
          aiKeys: 0,
        });
        expect(await owned(a, 'delete-me@example.org')).toEqual({
          users: 0,
          sessions: 0,
          passkeys: 0,
          links: 0,
          challenges: 0,
        });
        expect(await owned(b, 'keep-me@example.org')).toEqual({
          users: 1,
          sessions: 2,
          passkeys: 1,
          links: 1,
          challenges: 1,
        });
      });

      it('runs inside the caller transaction, so a later failure undoes all of it', async () => {
        const app = buildApp({ accounts: createAccounts(options()) });
        await app.ready();
        const c = await seed(app, 'rollback@example.org', '10.9.1.3');
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await deleteAccountAuthData(client, c);
          // The rest of the account's data (S-33) would be deleted here; it fails.
          await client.query('ROLLBACK');
        } finally {
          client.release();
        }
        expect(await owned(c, 'rollback@example.org')).toMatchObject({ users: 1, sessions: 2 });
      });

      it('returns zeros for an unknown user', async () => {
        expect(await deleteAccount(pool, 'no-such-user', NO_ACCOUNT_FILES)).toEqual({
          users: 0,
          sessions: 0,
          passkeys: 0,
          accounts: 0,
          pendingLinks: 0,
          challenges: 0,
          optInRecords: 0,
          routineVersions: 0,
          routineSnapshots: 0,
          photos: 0,
          pdfs: 0,
          childProfiles: 0,
          childConsents: 0,
          childSymbolChoices: 0,
          accountSymbolDefaults: 0,
          aiKeys: 0,
        });
      });
    });
  });
} else {
  describe.skip('accounts tables (database): PICTO_DATABASE_URL not set', () => {
    it('skipped', () => {});
  });
}
