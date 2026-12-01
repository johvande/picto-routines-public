// ADR-0083 settings, one by one, through the HTTP routes with the in-memory store.
// The same flows against PostgreSQL are in pg-auth.test.ts.
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app.js';
import {
  AUTH_TABLES,
  CHILD_CONSENT_WORDING_VERSION,
  DevMailbox,
  changeAccountEmail,
  childProfileStore,
  createAccounts,
  exportAccountAuthData,
  memoryAccountsDatabase,
  type Accounts,
  type MemoryAccountsDatabase,
} from './index.js';
import { createAuth } from './better-auth.js';
import { memoryPhotoFiles } from './photo-files.js';
import { testPng } from './test-support/photos.js';
import { readZip } from './test-support/zip-reader.js';
import { SoftwareAuthenticator } from './test-support/webauthn.js';

// Test-only value, not a secret.
const TEST_ONLY_AUTH_SECRET = 'test-only-auth-secret-not-for-any-real-deployment';
const PUBLIC_URL = 'http://localhost:5173';
const SESSION_COOKIE = '__Secure-picto.session_token';
const DAY = 24 * 60 * 60 * 1000;

let ipCounter = 0;
/** A fresh client address per test: Better Auth's rate-limit memory is per process. */
const nextIp = () => `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

interface Harness {
  app: FastifyInstance;
  accounts: Accounts;
  mailbox: DevMailbox;
  db: MemoryAccountsDatabase;
  logs: string[];
  ip: string;
}

async function setup(): Promise<Harness> {
  const logs: string[] = [];
  const mailbox = new DevMailbox({ log: (l) => logs.push(l) });
  const db = memoryAccountsDatabase();
  const accounts = createAccounts({
    database: { kind: 'memory', db },
    secret: TEST_ONLY_AUTH_SECRET,
    publicUrl: PUBLIC_URL,
    emailSender: mailbox,
    log: (l) => logs.push(l),
  });
  const app = buildApp({ accounts });
  await app.ready();
  return { app, accounts, mailbox, db, logs, ip: nextIp() };
}

const rows = (h: Harness, table: keyof typeof AUTH_TABLES) => h.db[AUTH_TABLES[table]] ?? [];

function cookiesFrom(res: LightMyRequestResponse): Map<string, string> {
  const out = new Map<string, string>();
  const raw = res.headers['set-cookie'];
  for (const line of Array.isArray(raw) ? raw : raw ? [raw] : []) {
    const [pair] = line.split(';');
    const eq = pair?.indexOf('=') ?? -1;
    if (pair && eq > 0) out.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return out;
}

const cookieHeader = (jar: Map<string, string>) => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');

function requestLink(h: Harness, body: Record<string, unknown>, ip = h.ip) {
  return h.app.inject({
    method: 'POST',
    url: '/v1/auth/sign-in/magic-link',
    remoteAddress: ip,
    headers: { origin: PUBLIC_URL },
    payload: body,
  });
}

/** The token from a mailed link: it sits in the URL fragment, which no server ever sees. */
const tokenOf = (url: string) => new URLSearchParams(new URL(url).hash.slice(1)).get('token') ?? '';

/** The POST the finish page sends when the parent presses the button. */
function verifyToken(
  h: Harness,
  token: string,
  { ip = h.ip, headers = {} }: { ip?: string; headers?: Record<string, string> } = {},
) {
  return h.app.inject({
    method: 'POST',
    url: '/v1/auth/magic-link/verify',
    remoteAddress: ip,
    headers: { origin: PUBLIC_URL, ...headers },
    payload: { token },
  });
}

const verify = (h: Harness, url: string, ip = h.ip) => verifyToken(h, tokenOf(url), { ip });

function lookUp(h: Harness, token: string, ip = h.ip) {
  return h.app.inject({
    method: 'POST',
    url: '/v1/auth/magic-link/lookup',
    remoteAddress: ip,
    headers: { origin: PUBLIC_URL },
    payload: { token },
  });
}

/** Full magic link login; returns the cookie jar of the new session. */
async function logIn(h: Harness, email = 'ouder@example.org'): Promise<Map<string, string>> {
  expect((await requestLink(h, { email })).statusCode).toBe(200);
  // The newest message: an IDN address arrives under its punycode form.
  const link = h.mailbox.messages().at(-1);
  if (!link) throw new Error('no link in the dev mailbox');
  const res = await verify(h, link.url);
  expect(res.statusCode).toBe(200);
  return cookiesFrom(res);
}

function me(h: Harness, jar: Map<string, string>) {
  return h.app.inject({
    method: 'GET',
    url: '/v1/auth/me',
    remoteAddress: h.ip,
    headers: { cookie: cookieHeader(jar) },
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('magic link (ADR-0083 point 1)', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await setup();
  });

  it('logs a new parent in and verifies the email (open sign-up, A6)', async () => {
    const jar = await logIn(h);
    const res = await me(h, jar);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      user: { email: 'ouder@example.org', emailVerified: true, locale: 'nl-BE' },
    });
  });

  it('mails a link to the web finish page, with the token in the fragment only', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    const url = new URL(h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    expect(url.origin).toBe(PUBLIC_URL);
    expect(url.pathname).toBe('/login/finish');
    expect(url.search).toBe('');
    expect(tokenOf(url.toString())).toMatch(/^[A-Za-z0-9]{32}$/);
  });

  it('does not log in on GET: a mail prefetcher neither gets a session nor burns the token', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    const token = tokenOf(h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    for (const url of [
      `/v1/auth/magic-link/verify?token=${token}`,
      `/v1/auth/magic-link/verify?token=${token}&callbackURL=%2F`,
    ]) {
      const res = await h.app.inject({ method: 'GET', url, remoteAddress: h.ip });
      expect(res.statusCode).toBe(404);
      expect(cookiesFrom(res).has(SESSION_COOKIE)).toBe(false);
    }
    expect(rows(h, 'session')).toHaveLength(0);
    expect(rows(h, 'verification')).toHaveLength(1);
    // The token still works from the finish page.
    expect(cookiesFrom(await verifyToken(h, token)).has(SESSION_COOKIE)).toBe(true);
  });

  it('creates a session on POST and answers with a status only', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    const res = await verify(h, h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: true });
    expect(res.headers.location).toBeUndefined();
    expect(cookiesFrom(res).has(SESSION_COOKIE)).toBe(true);
    expect(rows(h, 'session')).toHaveLength(1);
  });

  it('refuses the POST from another site and keeps the token', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    const token = tokenOf(h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    for (const headers of [{ origin: 'https://evil.example' }, { origin: '' }]) {
      const res = await verifyToken(h, token, { headers });
      expect(res.statusCode).toBe(403);
      expect(cookiesFrom(res).has(SESSION_COOKIE)).toBe(false);
    }
    expect(rows(h, 'verification')).toHaveLength(1);
  });

  it('looks up the address a link is for without using the link', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    const token = tokenOf(h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    const res = await lookUp(h, token);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ email: 'ouder@example.org' });
    expect(rows(h, 'session')).toHaveLength(0);
    expect(rows(h, 'verification')).toHaveLength(1);
    expect((await lookUp(h, `${token}x`)).json()).toEqual({ error: 'invalid-token' });
    expect((await lookUp(h, `${token}x`)).statusCode).toBe(400);
  });

  it('limits link look-ups to 5 per minute per client, apart from link checks', async () => {
    await requestLink(h, { email: 'ouder@example.org' }, nextIp());
    const token = tokenOf(h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    for (let i = 0; i < 5; i += 1) {
      expect((await lookUp(h, `wrong${i}`)).statusCode).toBe(400);
    }
    expect((await lookUp(h, 'wrong5')).statusCode).toBe(429);
    // The finish page looks up first; that must not use up the budget of the button.
    expect((await verifyToken(h, token)).statusCode).toBe(200);
  });

  it('reports a server fault as a failure, not as an invalid link', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    const token = tokenOf(h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    // The store fails: the memory adapter has no verification table any more.
    const saved = h.db[AUTH_TABLES.verification];
    delete h.db[AUTH_TABLES.verification];
    try {
      for (const res of [await lookUp(h, token), await verifyToken(h, token)]) {
        expect(res.statusCode).toBe(500);
        expect(res.json()).toEqual({ error: 'login-failed' });
      }
    } finally {
      h.db[AUTH_TABLES.verification] = saved ?? [];
      spy.mockRestore();
    }
  });

  it('ignores a callback URL, name or metadata from the client', async () => {
    await requestLink(h, {
      email: 'ouder@example.org',
      name: 'Lukas',
      callbackURL: 'https://evil.example/',
      metadata: { x: 1 },
    });
    const url = h.mailbox.latestFor('ouder@example.org')?.url ?? '';
    expect(new URL(url).origin).toBe(PUBLIC_URL);
    expect(url).not.toContain('evil.example');
    const res = await verifyToken(h, tokenOf(url));
    expect(res.statusCode).toBe(200);
    expect(res.headers.location).toBeUndefined();
  });

  it('expires links after 15 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = new Date('2026-11-02T08:00:00Z');
    vi.setSystemTime(start);
    await requestLink(h, { email: 'late@example.org' });
    const late = h.mailbox.latestFor('late@example.org')?.url ?? '';
    await requestLink(h, { email: 'ontime@example.org' });
    const onTime = h.mailbox.latestFor('ontime@example.org')?.url ?? '';

    vi.setSystemTime(start.getTime() + 14 * 60 * 1000);
    expect(cookiesFrom(await verify(h, onTime)).has(SESSION_COOKIE)).toBe(true);

    vi.setSystemTime(start.getTime() + 15 * 60 * 1000 + 1000);
    const res = await verify(h, late);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-token' });
    expect(cookiesFrom(res).has(SESSION_COOKIE)).toBe(false);
  });

  it('purges links nobody used once they expired, on the next link request', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = new Date('2026-11-02T08:00:00Z');
    vi.setSystemTime(start);
    await requestLink(h, { email: 'never-used@example.org' });
    const pendingFor = (email: string) =>
      rows(h, 'verification').filter((r) => String(r['value']).includes(email));
    expect(pendingFor('never-used@example.org')).toHaveLength(1);

    vi.setSystemTime(start.getTime() + 14 * 60 * 1000);
    await requestLink(h, { email: 'still-valid@example.org' }, nextIp());
    expect(pendingFor('never-used@example.org')).toHaveLength(1);

    vi.setSystemTime(start.getTime() + 15 * 60 * 1000 + 1000);
    await requestLink(h, { email: 'someone-else@example.org' }, nextIp());
    expect(pendingFor('never-used@example.org')).toHaveLength(0);
    expect(pendingFor('still-valid@example.org')).toHaveLength(1);
    expect(pendingFor('someone-else@example.org')).toHaveLength(1);
  });

  it('stores the link expiry 15 minutes ahead', async () => {
    const before = Date.now();
    await requestLink(h, { email: 'ouder@example.org' });
    const [pending] = rows(h, 'verification');
    const expiresAt = new Date(pending?.['expiresAt'] as Date).getTime();
    expect(expiresAt - before).toBeGreaterThanOrEqual(15 * 60 * 1000 - 1000);
    expect(expiresAt - before).toBeLessThanOrEqual(15 * 60 * 1000 + 1000);
  });

  it('works only once', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    const url = h.mailbox.latestFor('ouder@example.org')?.url ?? '';
    expect(cookiesFrom(await verify(h, url)).has(SESSION_COOKIE)).toBe(true);
    const again = await verify(h, url);
    expect(again.statusCode).toBe(400);
    expect(again.json()).toEqual({ error: 'invalid-token' });
    expect(cookiesFrom(again).has(SESSION_COOKIE)).toBe(false);
    expect(rows(h, 'verification')).toHaveLength(0);
    expect(rows(h, 'session')).toHaveLength(1);
  });

  it('never shows the session token in the answer', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    const res = await verify(h, h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    expect(res.body).not.toMatch(/token/i);
    expect(res.body).not.toContain(String(rows(h, 'session')[0]?.['token']));
  });

  it('rejects a tampered token', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    const token = tokenOf(h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    const res = await verifyToken(h, `${token}x`);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-token' });
  });

  it('stores only a hash of the token', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    const token = tokenOf(h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    expect(token).toMatch(/^[A-Za-z0-9]{32}$/);
    const stored = JSON.stringify(rows(h, 'verification'));
    expect(stored).not.toContain(token);
    const [pending] = rows(h, 'verification');
    expect(pending?.['identifier']).toMatch(/^magic-link:[A-Za-z0-9_-]{43}$/);
  });

  it('limits link requests to 5 per minute per client', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = new Date('2026-11-02T08:00:00Z').getTime();
    vi.setSystemTime(start);
    for (let i = 0; i < 5; i += 1) {
      expect((await requestLink(h, { email: `p${i}@example.org` })).statusCode).toBe(200);
    }
    const blocked = await requestLink(h, { email: 'p5@example.org' });
    expect(blocked.statusCode).toBe(429);
    expect(h.mailbox.latestFor('p5@example.org')).toBeUndefined();
    // Another client is not affected.
    expect((await requestLink(h, { email: 'p6@example.org' }, nextIp())).statusCode).toBe(200);
    // After the 60 s window the same client may ask again.
    vi.setSystemTime(start + 60 * 1000);
    expect((await requestLink(h, { email: 'p5@example.org' })).statusCode).toBe(200);
    expect(h.mailbox.latestFor('p5@example.org')).toBeDefined();
  });

  it('limits link verification to 5 per minute per client', async () => {
    for (let i = 0; i < 5; i += 1) {
      const res = await verifyToken(h, `wrong${i}`);
      expect(res.statusCode).toBe(400);
    }
    await requestLink(h, { email: 'ouder@example.org' }, nextIp());
    const good = h.mailbox.latestFor('ouder@example.org')?.url ?? '';
    expect((await verify(h, good)).statusCode).toBe(429);
  });

  it('takes the client address from the connection, not from a header the client sends', async () => {
    for (let i = 0; i < 5; i += 1) {
      await h.app.inject({
        method: 'POST',
        url: '/v1/auth/sign-in/magic-link',
        remoteAddress: h.ip,
        headers: { origin: PUBLIC_URL, 'x-picto-client-ip': nextIp(), 'x-forwarded-for': nextIp() },
        payload: { email: `p${i}@example.org` },
      });
    }
    expect((await requestLink(h, { email: 'p5@example.org' })).statusCode).toBe(429);
  });

  it('refuses an invalid email address', async () => {
    const res = await requestLink(h, { email: 'not an email' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-email' });
    expect(h.mailbox.messages()).toHaveLength(0);
  });
});

describe('email addresses with an IDN domain (S19-5)', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await setup();
  });

  it('accepts user@bücher.de and sends the link to its punycode form', async () => {
    const res = await requestLink(h, { email: 'user@bücher.de' });
    expect(res.statusCode).toBe(200);
    expect(h.mailbox.messages().map((m) => m.to)).toEqual(['user@xn--bcher-kva.de']);
  });

  it('maps user@bücher.de and user@xn--bcher-kva.de to the same account', async () => {
    const first = await logIn(h, 'user@bücher.de');
    const second = await logIn(h, 'user@xn--bcher-kva.de');
    expect(rows(h, 'user')).toHaveLength(1);
    const a = (await me(h, first)).json() as { user: { id: string; email: string } };
    const b = (await me(h, second)).json() as { user: { id: string; email: string } };
    expect(a.user.id).toBe(b.user.id);
    expect(a.user.email).toBe('user@xn--bcher-kva.de');
  });

  it('accepts a decomposed (NFD) IDN domain as the same account', async () => {
    await logIn(h, 'user@bücher.de');
    await logIn(h, 'user@xn--bcher-kva.de');
    expect(rows(h, 'user')).toHaveLength(1);
  });

  // S19-5, decided by Johan on 31 Oct 2026: non-ASCII local parts are not allowed, with a
  // stable error code of their own so the web app can say why.
  it.each(['zoë@example.be', 'ζωή@example.gr', 'Zoë@example.be', 'zoë@bücher.de'])(
    'refuses %s with 400 email-local-part-not-ascii (non-ASCII local part)',
    async (email) => {
      const res = await requestLink(h, { email });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'email-local-part-not-ascii' });
      expect(h.mailbox.messages()).toHaveLength(0);
    },
  );

  it('keeps invalid-email for other invalid addresses', async () => {
    const res = await requestLink(h, { email: 'zoe@exa mple.be' });
    expect(res.json()).toEqual({ error: 'invalid-email' });
  });
});

describe('no account probing (ADR-0083 point 2)', () => {
  it('answers the same for a known and an unknown email', async () => {
    const h = await setup();
    await logIn(h, 'known@example.org');
    const known = await requestLink(h, { email: 'known@example.org' }, nextIp());
    const unknown = await requestLink(h, { email: 'unknown@example.org' }, nextIp());
    expect(unknown.statusCode).toBe(known.statusCode);
    expect(unknown.body).toBe(known.body);
    expect(known.json()).toEqual({ status: true });
    expect(cookiesFrom(known).size).toBe(0);
    expect(cookiesFrom(unknown).size).toBe(0);
    // Both get a link: the unknown address becomes an account when the link is used (A6).
    expect(h.mailbox.latestFor('unknown@example.org')).toBeDefined();
  });
});

async function registerPasskeyFor(
  h: Harness,
  jar: Map<string, string>,
  authenticator: SoftwareAuthenticator,
) {
  const optionsRes = await h.app.inject({
    method: 'GET',
    url: '/v1/auth/passkey/generate-register-options',
    remoteAddress: h.ip,
    headers: { cookie: cookieHeader(jar) },
  });
  expect(optionsRes.statusCode).toBe(200);
  const challengeJar = new Map([...jar, ...cookiesFrom(optionsRes)]);
  return h.app.inject({
    method: 'POST',
    url: '/v1/auth/passkey/verify-registration',
    remoteAddress: h.ip,
    headers: { cookie: cookieHeader(challengeJar), origin: PUBLIC_URL },
    payload: { response: authenticator.create(optionsRes.json()), name: 'Telefoon' },
  });
}

describe('passkeys (ADR-0083 point 3)', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await setup();
  });

  const registerPasskey = (jar: Map<string, string>, authenticator: SoftwareAuthenticator) =>
    registerPasskeyFor(h, jar, authenticator);

  async function passkeyLogin(authenticator: SoftwareAuthenticator) {
    const optionsRes = await h.app.inject({
      method: 'GET',
      url: '/v1/auth/passkey/generate-authenticate-options',
      remoteAddress: h.ip,
    });
    expect(optionsRes.statusCode).toBe(200);
    return h.app.inject({
      method: 'POST',
      url: '/v1/auth/passkey/verify-authentication',
      remoteAddress: h.ip,
      headers: { cookie: cookieHeader(cookiesFrom(optionsRes)), origin: PUBLIC_URL },
      payload: { response: authenticator.get(optionsRes.json()) },
    });
  }

  it('can be added after a magic link login and then used to log in', async () => {
    const jar = await logIn(h);
    const authenticator = new SoftwareAuthenticator(PUBLIC_URL);
    const registered = await registerPasskey(jar, authenticator);
    expect(registered.statusCode).toBe(200);
    // The browser gets a confirmation, not the stored key record.
    expect(registered.json()).toEqual({ status: true });
    expect(rows(h, 'passkey')).toHaveLength(1);

    const before = new Date(rows(h, 'user')[0]?.['lastLoginAt'] as Date).getTime();
    await new Promise((r) => setTimeout(r, 5));
    const login = await passkeyLogin(authenticator);
    expect(login.statusCode).toBe(200);
    // A passkey login counts as a login for the inactivity purge.
    expect(new Date(rows(h, 'user')[0]?.['lastLoginAt'] as Date).getTime()).toBeGreaterThan(before);
    const passkeyJar = cookiesFrom(login);
    expect(passkeyJar.has(SESSION_COOKIE)).toBe(true);
    expect((await me(h, passkeyJar)).json()).toMatchObject({
      user: { email: 'ouder@example.org' },
    });
  });

  it('lists passkeys without public keys or counters', async () => {
    const jar = await logIn(h);
    await registerPasskey(jar, new SoftwareAuthenticator(PUBLIC_URL));
    const res = await h.app.inject({
      method: 'GET',
      url: '/v1/auth/passkey/list-user-passkeys',
      remoteAddress: h.ip,
      headers: { cookie: cookieHeader(jar) },
    });
    expect(res.statusCode).toBe(200);
    const [item] = res.json() as Record<string, unknown>[];
    expect(Object.keys(item ?? {}).sort()).toEqual(
      ['backedUp', 'createdAt', 'deviceType', 'id', 'name'].sort(),
    );
    expect(item?.['name']).toBe('Telefoon');
  });

  it('cannot be registered without a login (no passkey-first accounts)', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: '/v1/auth/passkey/generate-register-options',
      remoteAddress: h.ip,
    });
    expect(res.statusCode).toBe(401);
    expect(rows(h, 'user')).toHaveLength(0);
  });

  it('an unknown passkey creates no account and no session', async () => {
    const login = await passkeyLogin(new SoftwareAuthenticator(PUBLIC_URL));
    expect(login.statusCode).toBe(401);
    expect(cookiesFrom(login).has(SESSION_COOKIE)).toBe(false);
    expect(rows(h, 'user')).toHaveLength(0);
  });

  it('is never required: a parent with a passkey can still log in by magic link', async () => {
    const jar = await logIn(h);
    await registerPasskey(jar, new SoftwareAuthenticator(PUBLIC_URL));
    const again = await logIn(h);
    expect((await me(h, again)).statusCode).toBe(200);
  });

  it('can be deleted by its owner', async () => {
    const jar = await logIn(h);
    await registerPasskey(jar, new SoftwareAuthenticator(PUBLIC_URL));
    const id = rows(h, 'passkey')[0]?.['id'];
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/passkey/delete-passkey',
      remoteAddress: h.ip,
      headers: { cookie: cookieHeader(jar), origin: PUBLIC_URL },
      payload: { id },
    });
    expect(res.statusCode).toBe(200);
    expect(rows(h, 'passkey')).toHaveLength(0);
  });
});

describe('no passwords and no social login (ADR-0083 point 4)', () => {
  it.each([
    ['POST', '/v1/auth/sign-up/email'],
    ['POST', '/v1/auth/sign-in/email'],
    ['POST', '/v1/auth/sign-in/social'],
    ['POST', '/v1/auth/update-user'],
    ['POST', '/v1/auth/change-email'],
    ['POST', '/v1/auth/request-password-reset'],
    ['GET', '/v1/auth/get-session'],
  ] as const)('%s %s is not served', async (method, url) => {
    const h = await setup();
    const res = await h.app.inject({
      method,
      url,
      remoteAddress: h.ip,
      headers: { origin: PUBLIC_URL },
      payload: method === 'POST' ? { email: 'a@example.org', password: 'pw-123456789' } : undefined,
    });
    expect(res.statusCode).toBe(404);
  });

  it('the auth component itself refuses email and password sign-up', async () => {
    const db = memoryAccountsDatabase();
    const auth = createAuth({
      database: { kind: 'memory', db },
      secret: TEST_ONLY_AUTH_SECRET,
      publicUrl: PUBLIC_URL,
      emailSender: new DevMailbox({ log: () => {} }),
      log: () => {},
    });
    const res = await auth.handler(
      new Request(`${PUBLIC_URL}/v1/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: PUBLIC_URL },
        body: JSON.stringify({ email: 'a@example.org', password: 'pw-123456789', name: 'A' }),
      }),
    );
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(db[AUTH_TABLES.user] ?? []).toHaveLength(0);
    expect(auth.options.socialProviders ?? {}).toEqual({});
  });
});

describe('sessions (ADR-0083 point 5)', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await setup();
  });

  it('uses an httpOnly, Secure, SameSite=Lax cookie that lasts 30 days', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    const res = await verify(h, h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    const raw = [res.headers['set-cookie']].flat().find((c) => c?.startsWith(SESSION_COOKIE));
    const attrs = (raw ?? '').split(';').map((a) => a.trim().toLowerCase());
    expect(attrs).toContain('httponly');
    expect(attrs).toContain('secure');
    expect(attrs).toContain('samesite=lax');
    expect(attrs).toContain(`max-age=${30 * 24 * 60 * 60}`);
    expect(attrs).toContain('path=/');
  });

  it('slides: activity extends the session to 30 days from the last refresh', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = new Date('2026-11-02T08:00:00Z').getTime();
    vi.setSystemTime(start);
    const jar = await logIn(h);
    const [created] = rows(h, 'session');
    expect(new Date(created?.['expiresAt'] as Date).getTime()).toBe(start + 30 * DAY);

    vi.setSystemTime(start + 20 * DAY);
    const res = await me(h, jar);
    expect(res.statusCode).toBe(200);
    const [session] = rows(h, 'session');
    expect(new Date(session?.['expiresAt'] as Date).getTime()).toBe(start + 50 * DAY);
    // The browser cookie is renewed too.
    expect(cookiesFrom(res).has(SESSION_COOKIE)).toBe(true);

    vi.setSystemTime(start + 49 * DAY);
    expect((await me(h, jar)).statusCode).toBe(200);
  });

  it('ends a session after 30 days without activity', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = new Date('2026-11-02T08:00:00Z').getTime();
    vi.setSystemTime(start);
    const jar = await logIn(h);
    vi.setSystemTime(start + 30 * DAY + 60_000);
    expect((await me(h, jar)).statusCode).toBe(200);
    expect((await me(h, jar)).json()).toEqual({ user: null });
  });

  it('refuses logout from another site', async () => {
    const jar = await logIn(h);
    const out = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      remoteAddress: h.ip,
      headers: { cookie: cookieHeader(jar), origin: 'https://evil.example' },
    });
    expect(out.statusCode).toBe(403);
    expect(rows(h, 'session')).toHaveLength(1);
  });

  it('revokes the session on the server at logout', async () => {
    const jar = await logIn(h);
    const out = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      remoteAddress: h.ip,
      headers: { cookie: cookieHeader(jar), origin: PUBLIC_URL },
    });
    expect(out.statusCode).toBe(204);
    expect(rows(h, 'session')).toHaveLength(0);
    // The old cookie no longer works, even if the browser kept it.
    expect((await me(h, jar)).statusCode).toBe(200);
    expect((await me(h, jar)).json()).toEqual({ user: null });
    // And the browser is told to drop it.
    expect(cookiesFrom(out).get(SESSION_COOKIE)).toBe('');
  });

  it('logout without a session is harmless', async () => {
    const out = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      remoteAddress: h.ip,
      headers: { origin: PUBLIC_URL },
    });
    expect(out.statusCode).toBe(204);
  });

  it('answers logged-out for /me without a login, and not 401', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/v1/auth/me', remoteAddress: h.ip });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ user: null });
    expect(res.headers['www-authenticate']).toBeUndefined();
  });
});

describe('data minimisation (ADR-0083 point 6)', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await setup();
  });

  it('keeps the name empty and stores no image', async () => {
    await requestLink(h, { email: 'ouder@example.org', name: 'Lukas zijn mama' });
    await verify(h, h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    const [user] = rows(h, 'user');
    expect(user?.['name']).toBe('');
    expect(user?.['image'] ?? null).toBeNull();
  });

  it('keeps the name empty even when the auth component is called directly with one', async () => {
    const mailbox = new DevMailbox({ log: () => {} });
    const db = memoryAccountsDatabase();
    const auth = createAuth({
      database: { kind: 'memory', db },
      secret: TEST_ONLY_AUTH_SECRET,
      publicUrl: PUBLIC_URL,
      emailSender: mailbox,
      log: () => {},
    });
    await auth.handler(
      new Request(`${PUBLIC_URL}/v1/auth/sign-in/magic-link`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: PUBLIC_URL },
        body: JSON.stringify({ email: 'direct@example.org', name: 'Lukas zijn papa' }),
      }),
    );
    const token = tokenOf(mailbox.latestFor('direct@example.org')?.url ?? '');
    await auth.handler(
      new Request(`${PUBLIC_URL}/v1/auth/magic-link/verify?token=${token}&callbackURL=%2F`),
    );
    const [user] = db[AUTH_TABLES.user] ?? [];
    expect(user?.['email']).toBe('direct@example.org');
    expect(user?.['name']).toBe('');
  });

  it('stores no IP address and no user agent on sessions', async () => {
    await requestLink(h, { email: 'ouder@example.org' });
    await verifyToken(h, tokenOf(h.mailbox.latestFor('ouder@example.org')?.url ?? ''), {
      headers: { 'user-agent': 'Mozilla/5.0 Test', 'x-forwarded-for': '203.0.113.9' },
    });
    const [session] = rows(h, 'session');
    expect(session?.['ipAddress'] ?? null).toBeNull();
    expect(session?.['userAgent'] ?? null).toBeNull();
    expect(JSON.stringify(rows(h, 'session'))).not.toMatch(/203\.0\.113\.9|Mozilla|10\.0\./);
  });

  it('keeps IP address and user agent empty after a sliding session refresh', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = new Date('2026-11-02T08:00:00Z').getTime();
    vi.setSystemTime(start);
    const jar = await logIn(h);
    vi.setSystemTime(start + 2 * DAY);
    const res = await h.app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      remoteAddress: h.ip,
      headers: {
        cookie: cookieHeader(jar),
        'user-agent': 'Mozilla/5.0 Refresh',
        'x-forwarded-for': '203.0.113.10',
      },
    });
    expect(res.statusCode).toBe(200);
    const [session] = rows(h, 'session');
    // The refresh happened (expiry moved), and still nothing about the client was kept.
    expect(new Date(session?.['expiresAt'] as Date).getTime()).toBe(start + 32 * DAY);
    expect(session?.['ipAddress'] ?? null).toBeNull();
    expect(session?.['userAgent'] ?? null).toBeNull();
    expect(JSON.stringify(rows(h, 'session'))).not.toMatch(/203\.0\.113\.10|Mozilla|10\.0\./);
  });

  it('records the last login time (feeds the 12-month purge, ADR-0083 point 7)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-02T08:00:00Z'));
    await logIn(h);
    vi.setSystemTime(new Date('2026-11-05T09:30:00Z'));
    await logIn(h);
    const [user] = rows(h, 'user');
    expect(new Date(user?.['lastLoginAt'] as Date).toISOString()).toBe('2026-11-05T09:30:00.000Z');
  });

  it('keeps the last login time current for a parent who stays logged in', async () => {
    // A 30-day sliding session means an active parent may never log in again; the session
    // refresh (at most once a day) must count, or the purge would hit active accounts.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-02T08:00:00Z'));
    const jar = await logIn(h);
    vi.setSystemTime(new Date('2026-11-22T10:00:00Z'));
    expect((await me(h, jar)).statusCode).toBe(200);
    const [user] = rows(h, 'user');
    expect(new Date(user?.['lastLoginAt'] as Date).toISOString()).toBe('2026-11-22T10:00:00.000Z');
  });

  it('never logs an email address, token or link', async () => {
    const consoleLines: string[] = [];
    const capture = (...args: unknown[]) => consoleLines.push(args.map(String).join(' '));
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(capture),
    );
    try {
      const jar = await logIn(h, 'geheim.adres@example.org');
      const url = h.mailbox.latestFor('geheim.adres@example.org')?.url ?? '';
      await verify(h, url); // reused link: error path
      await verifyToken(h, 'bogus');
      await lookUp(h, 'bogus');
      await lookUp(h, tokenOf(url));
      await requestLink(h, { email: 'not an email' });
      await h.app.inject({
        method: 'POST',
        url: '/v1/auth/passkey/verify-authentication',
        remoteAddress: h.ip,
        headers: { cookie: cookieHeader(jar), origin: PUBLIC_URL },
        payload: { response: { id: 'x' } },
      });
      const token = tokenOf(url);
      expect(token).not.toBe('');
      const all = [...h.logs, ...consoleLines].join('\n');
      expect(h.logs.length).toBeGreaterThan(0);
      expect(all).not.toContain('geheim.adres');
      expect(all).not.toContain(token);
      expect(all).not.toContain('magic-link/verify');
      expect(all).not.toContain('login/finish');
      expect(all).not.toContain(jar.get(SESSION_COOKIE)?.split('.')[0] ?? 'no-cookie');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe('export of the login data (ADR-0083 point 7, in memory)', () => {
  it('returns the account record and passkey metadata only', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-02T08:00:00Z'));
    const h = await setup();
    const jar = await logIn(h);
    await registerPasskeyFor(h, jar, new SoftwareAuthenticator(PUBLIC_URL));
    await requestLink(h, { email: 'ouder@example.org' }); // a pending link
    const userId = String(rows(h, 'user')[0]?.['id']);
    const children = childProfileStore({ kind: 'memory', db: h.db });
    const lukas = await children.create(userId, { nickname: 'Lukas', ageBand: '6-8' });
    await children.recordConsent(userId, lukas.id, CHILD_CONSENT_WORDING_VERSION, 'en');
    await children.create('another-parent', { nickname: 'Other', ageBand: null });

    const data = await exportAccountAuthData({ kind: 'memory', db: h.db }, userId);
    expect(data).toEqual({
      email: 'ouder@example.org',
      emailVerified: true,
      createdAt: '2026-11-02T08:00:00.000Z',
      updatedAt: expect.any(String),
      lastLoginAt: '2026-11-02T08:00:00.000Z',
      language: 'nl-BE',
      passkeys: [
        {
          name: 'Telefoon',
          createdAt: '2026-11-02T08:00:00.000Z',
          deviceType: expect.any(String),
          backedUp: expect.any(Boolean),
        },
      ],
      children: [
        {
          nickname: 'Lukas',
          ageBand: '6-8',
          createdAt: '2026-11-02T08:00:00.000Z',
          consents: [
            {
              wordingVersion: CHILD_CONSENT_WORDING_VERSION,
              locale: 'en',
              givenAt: '2026-11-02T08:00:00.000Z',
            },
          ],
          // Symbol choices have their own tests (symbol-choices, pg-symbol-choices).
          symbolChoices: [],
          // Routines have their own tests (routine-versions, pg-routine-versions).
          routines: [],
          // Photos have their own tests (photos, pg-photos).
          photos: [],
          // Stored PDFs have their own tests (routine-pdfs, pg-routine-pdfs).
          pdfs: [],
        },
      ],
      optIns: [],
      symbolDefaults: [],
    });
    expect(JSON.stringify(data)).not.toContain(lukas.id);
  });

  it('never contains a public key, counter, credential id, session token or link token', async () => {
    const h = await setup();
    const jar = await logIn(h);
    await registerPasskeyFor(h, jar, new SoftwareAuthenticator(PUBLIC_URL));
    await requestLink(h, { email: 'ouder@example.org' });
    const userId = String(rows(h, 'user')[0]?.['id']);
    const linkToken = tokenOf(h.mailbox.latestFor('ouder@example.org')?.url ?? '');
    const [passkey] = rows(h, 'passkey');
    const [session] = rows(h, 'session');
    const [pending] = rows(h, 'verification');

    const json = JSON.stringify(await exportAccountAuthData({ kind: 'memory', db: h.db }, userId));
    for (const key of ['publicKey', 'counter', 'credentialID', 'token', 'id', 'userId', 'aaguid']) {
      expect(json).not.toContain(`"${key}"`);
    }
    for (const secret of [
      passkey?.['publicKey'],
      passkey?.['credentialID'],
      passkey?.['id'],
      session?.['token'],
      jar.get(SESSION_COOKIE),
      linkToken,
      pending?.['identifier'],
      userId,
    ]) {
      expect(typeof secret === 'string' && secret.length > 0).toBe(true);
      expect(json).not.toContain(String(secret));
    }
  });

  it('returns null for an unknown user', async () => {
    const h = await setup();
    expect(await exportAccountAuthData({ kind: 'memory', db: h.db }, 'no-such-user')).toBeNull();
  });
});

describe('support email change (A7, in memory)', () => {
  const pendingFor = (h: Harness, email: string) =>
    rows(h, 'verification').filter((r) => String(r['value']).toLowerCase().includes(email));

  it('revokes sessions, drops pending links for both addresses and updates the email', async () => {
    const h = await setup();
    const jar = await logIn(h, 'oud@example.org');
    await logIn(h, 'oud@example.org'); // a second session
    await logIn(h, 'andere@example.org'); // another parent, untouched
    await requestLink(h, { email: 'oud@example.org' }, nextIp());
    await requestLink(h, { email: 'nieuw@bücher.de' }, nextIp());
    const user = rows(h, 'user').find((u) => u['email'] === 'oud@example.org');
    const userId = String(user?.['id']);

    const result = await changeAccountEmail(
      { kind: 'memory', db: h.db },
      userId,
      'Nieuw@bücher.de',
    );
    expect(result).toEqual({
      email: 'nieuw@xn--bcher-kva.de',
      sessionsRevoked: 2,
      pendingLinksDeleted: 2,
    });
    expect(rows(h, 'user').find((u) => u['id'] === userId)?.['email']).toBe(
      'nieuw@xn--bcher-kva.de',
    );
    expect(rows(h, 'session').filter((s) => s['userId'] === userId)).toHaveLength(0);
    expect(rows(h, 'session')).toHaveLength(1);
    expect(pendingFor(h, 'oud@example.org')).toHaveLength(0);
    expect(pendingFor(h, 'nieuw@')).toHaveLength(0);
    expect((await me(h, jar)).statusCode).toBe(200);
    expect((await me(h, jar)).json()).toEqual({ user: null });

    // The parent logs in with the new address into the same account.
    await logIn(h, 'nieuw@xn--bcher-kva.de');
    expect(rows(h, 'user')).toHaveLength(2);
    expect(rows(h, 'session').filter((s) => s['userId'] === userId)).toHaveLength(1);
  });

  it('refuses an address that belongs to another account and changes nothing', async () => {
    const h = await setup();
    await logIn(h, 'a@example.org');
    await logIn(h, 'b@example.org');
    const before = JSON.stringify(h.db);
    const a = String(rows(h, 'user').find((u) => u['email'] === 'a@example.org')?.['id']);
    await expect(
      changeAccountEmail({ kind: 'memory', db: h.db }, a, 'B@Example.org'),
    ).rejects.toMatchObject({ code: 'email-in-use' });
    expect(JSON.stringify(h.db)).toBe(before);
  });

  it.each([
    ['zoë@example.be', 'invalid-email'],
    ['not an email', 'invalid-email'],
    ['a,b@example.org', 'invalid-email'],
    ['"q"@example.org', 'invalid-email'],
    ['a<b@example.org', 'invalid-email'],
    ['a@example..org', 'invalid-email'],
    ['a..b@example.org', 'invalid-email'],
  ])('refuses %s', async (email, code) => {
    const h = await setup();
    await logIn(h, 'a@example.org');
    const a = String(rows(h, 'user')[0]?.['id']);
    await expect(changeAccountEmail({ kind: 'memory', db: h.db }, a, email)).rejects.toMatchObject({
      code,
    });
  });

  it('refuses an unknown user', async () => {
    const h = await setup();
    await expect(
      changeAccountEmail({ kind: 'memory', db: h.db }, 'no-such-user', 'x@example.org'),
    ).rejects.toMatchObject({ code: 'account-not-found' });
  });

  it('is not reachable over HTTP', async () => {
    const h = await setup();
    const jar = await logIn(h, 'a@example.org');
    for (const url of [
      '/v1/auth/change-email',
      '/v1/auth/change-account-email',
      '/v1/auth/update-user',
    ]) {
      const res = await h.app.inject({
        method: 'POST',
        url,
        remoteAddress: h.ip,
        headers: { cookie: cookieHeader(jar), origin: PUBLIC_URL },
        payload: { newEmail: 'x@example.org', email: 'x@example.org' },
      });
      expect(res.statusCode).toBe(404);
    }
    expect(rows(h, 'user')[0]?.['email']).toBe('a@example.org');
  });
});

describe('without login configured', () => {
  it('answers 503 on the auth routes', async () => {
    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/v1/auth/me' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'login-unavailable' });
  });

  it('answers 503 on the AI settings routes (ADR-0089)', async () => {
    const app = buildApp();
    for (const [method, url] of [
      ['GET', '/v1/settings/ai'],
      ['PUT', '/v1/settings/ai'],
      ['DELETE', '/v1/settings/ai'],
      ['POST', '/v1/settings/ai/test'],
    ] as const) {
      const res = await app.inject({ method, url });
      expect(res.statusCode, `${method} ${url}`).toBe(503);
      expect(res.json()).toEqual({ error: 'login-unavailable' });
    }
  });
});

describe('createAccounts with a private bucket (S-25)', () => {
  it('deletes the child stored PDFs when a photo of the child is deleted', async () => {
    const db = memoryAccountsDatabase();
    const accounts = createAccounts({
      database: { kind: 'memory', db },
      secret: TEST_ONLY_AUTH_SECRET,
      publicUrl: PUBLIC_URL,
      emailSender: new DevMailbox({ log: () => undefined }),
      log: () => undefined,
      photoFiles: memoryPhotoFiles(),
    });
    const child = await accounts.children.create('parent-a', { nickname: 'Lukas', ageBand: null });
    const key = { accountId: 'parent-a', childId: child.id };
    const photo = await accounts.photos?.upload(key, testPng(), 'image/png');
    if (!photo || !('photo' in photo)) throw new Error('no photo');
    await accounts.pdfs?.save(key, {
      routineId: '0b6a7c1e-1d2f-4a3b-8c4d-5e6f7a8b9c0d',
      version: 1,
      pdf: new TextEncoder().encode('%PDF-1.7\n'),
      pageCount: 1,
    });
    expect(await accounts.pdfs?.list(key)).toHaveLength(1);
    expect(await accounts.photos?.remove(key, photo.photo.id)).toBe(true);
    expect(await accounts.pdfs?.list(key)).toEqual([]);
  });
});

describe('export my data and delete account through createAccounts (S-33)', () => {
  it('exports the logged-in parent ZIP, then deletes the account and mails the notice', async () => {
    const h = await setup();
    const jar = await logIn(h);
    const userId = String(rows(h, 'user')[0]?.['id']);
    await h.accounts.children.create(userId, { nickname: 'Lukas', ageBand: null });
    const purged: string[] = [];
    h.accounts.dataRights.onAccountDeleted((id) => purged.push(id));
    const headers = { origin: PUBLIC_URL, cookie: cookieHeader(jar) };

    const exported = await h.app.inject({
      method: 'POST',
      url: '/v1/account/export',
      remoteAddress: h.ip,
      headers,
    });
    expect(exported.statusCode).toBe(200);
    const [account] = readZip(new Uint8Array(exported.rawPayload));
    expect(account?.name).toBe('account.json');
    const data = JSON.parse(new TextDecoder().decode(account?.bytes)) as {
      email: string;
      children: { nickname: string }[];
    };
    expect(data.email).toBe('ouder@example.org');
    expect(data.children.map((c) => c.nickname)).toEqual(['Lukas']);

    h.logs.length = 0;
    const deleted = await h.app.inject({
      method: 'POST',
      url: '/v1/account/delete',
      remoteAddress: h.ip,
      headers,
      payload: { confirmEmail: 'ouder@example.org' },
    });
    expect(deleted.json()).toEqual({ deleted: true, confirmationSent: true });
    expect(purged).toEqual([userId]);
    expect(h.mailbox.accountDeletedNotices()).toEqual([
      { to: 'ouder@example.org', locale: 'nl-BE' },
    ]);
    // Nothing of the account is left in any table, and the session no longer logs in.
    for (const [table, list] of Object.entries(h.db)) {
      expect(JSON.stringify(list), table).not.toContain(userId);
      expect(JSON.stringify(list), table).not.toContain('ouder@example.org');
    }
    expect((await me(h, jar)).statusCode).toBe(200);
    expect((await me(h, jar)).json()).toEqual({ user: null });
    expect(h.logs.join('\n')).not.toContain('ouder@example.org');
    expect(h.logs.join('\n')).not.toContain('Lukas');
  });

  it('refuses deletion with a session refreshed today but created two days ago (S33-9)', async () => {
    const h = await setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = new Date('2026-11-02T08:00:00Z').getTime();
    vi.setSystemTime(start);
    const jar = await logIn(h);
    const deleteWith = (cookies: Map<string, string>) =>
      h.app.inject({
        method: 'POST',
        url: '/v1/account/delete',
        remoteAddress: h.ip,
        headers: { origin: PUBLIC_URL, cookie: cookieHeader(cookies) },
        payload: { confirmEmail: 'ouder@example.org' },
      });

    // The sliding refresh moves expiresAt and updatedAt, never createdAt.
    vi.setSystemTime(start + 2 * DAY);
    expect((await me(h, jar)).statusCode).toBe(200);
    const [session] = rows(h, 'session');
    expect(new Date(session?.['expiresAt'] as Date).getTime()).toBe(start + 32 * DAY);
    expect(new Date(session?.['updatedAt'] as Date).getTime()).toBe(start + 2 * DAY);
    expect(new Date(session?.['createdAt'] as Date).getTime()).toBe(start);

    const refused = await deleteWith(jar);
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual({ error: 'fresh-login-required' });
    expect(rows(h, 'user')).toHaveLength(1);
    expect(h.mailbox.accountDeletedNotices()).toEqual([]);

    // A new magic link login makes a fresh session, which may delete.
    const fresh = await logIn(h);
    vi.setSystemTime(start + 2 * DAY + 9 * 60_000);
    const deleted = await deleteWith(fresh);
    expect(deleted.json()).toEqual({ deleted: true, confirmationSent: true });
    expect(rows(h, 'user')).toEqual([]);
  });
});
