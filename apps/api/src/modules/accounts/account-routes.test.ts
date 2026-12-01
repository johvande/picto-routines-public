// Export and delete routes (S-33): login, own account only, our web origin, a fresh login for
// deletion (S33-9), typed confirmation.
// The service behind them is data-rights.test.ts; here a fake records the calls.
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_DELETE_PATH,
  ACCOUNT_EXPORT_PATH,
  FRESH_LOGIN_MAX_AGE_MS,
  registerAccountRoutes,
  registerAccountUnavailable,
} from './account-routes.js';
import { createFakeAuthService, type AuthUser } from './auth-service.js';
import type { DataRights } from './data-rights.js';
import { zipStream } from './zip.js';
import { readZip } from './test-support/zip-reader.js';

const PUBLIC_URL = 'http://localhost:5173';
const ORIGIN = { origin: PUBLIC_URL };
const parent: AuthUser = {
  id: 'parent-a',
  email: 'ouder@xn--bcher-kva.example',
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
};

async function* one() {
  yield { name: 'account.json', bytes: new TextEncoder().encode('{}') };
}

/** A fixed clock for the fresh-login checks (S33-9). */
const NOW = Date.parse('2026-11-02T10:00:00Z');

async function setup(
  options: {
    login?: AuthUser | null;
    rights?: Partial<DataRights>;
    /** Session age in milliseconds; default a fresh login. */
    sessionAgeMs?: number;
  } = {},
) {
  const calls: string[] = [];
  const lines: string[] = [];
  const rights: DataRights = {
    exportArchive: (id) => {
      calls.push(`export:${id}`);
      return Promise.resolve(zipStream(one()));
    },
    deleteAccount: (user) => {
      calls.push(`delete:${user.id}`);
      return Promise.resolve({ confirmationSent: true });
    },
    onAccountDeleted: () => undefined,
    ...options.rights,
  };
  const service = createFakeAuthService(options.login === undefined ? parent : options.login, {
    sessionCreatedAt: new Date(NOW - (options.sessionAgeMs ?? 0)),
  });
  const app = Fastify();
  registerAccountRoutes(app, {
    service,
    rights,
    publicUrl: PUBLIC_URL,
    log: (l) => lines.push(l),
    now: () => NOW,
  });
  await app.ready();
  return { app, calls, lines };
}

describe('POST /v1/account/export', () => {
  it('streams the logged-in parent ZIP as a download, never cached', async () => {
    const { app, calls } = await setup();
    const res = await app.inject({ method: 'POST', url: ACCOUNT_EXPORT_PATH, headers: ORIGIN });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    expect(res.headers['content-disposition']).toBe('attachment; filename="picto-export.zip"');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(readZip(new Uint8Array(res.rawPayload)).map((e) => e.name)).toEqual(['account.json']);
    expect(calls).toEqual(['export:parent-a']);
  });

  it('refuses without login, from another origin or without an origin', async () => {
    const anon = await setup({ login: null });
    const res = await anon.app.inject({
      method: 'POST',
      url: ACCOUNT_EXPORT_PATH,
      headers: ORIGIN,
    });
    expect(res.statusCode).toBe(401);
    const { app, calls } = await setup();
    for (const headers of [{ origin: 'https://evil.example' }, {}]) {
      const r = await app.inject({ method: 'POST', url: ACCOUNT_EXPORT_PATH, headers });
      expect(r.statusCode).toBe(403);
      expect(r.json()).toEqual({ error: 'forbidden-origin' });
    }
    expect(calls).toEqual([]);
  });

  it('answers 413 over the size limit and 401 for an account that is gone', async () => {
    const big = await setup({ rights: { exportArchive: () => Promise.resolve('too-large') } });
    const res = await big.app.inject({ method: 'POST', url: ACCOUNT_EXPORT_PATH, headers: ORIGIN });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ error: 'export-too-large' });
    const gone = await setup({ rights: { exportArchive: () => Promise.resolve(null) } });
    const r = await gone.app.inject({ method: 'POST', url: ACCOUNT_EXPORT_PATH, headers: ORIGIN });
    expect(r.statusCode).toBe(401);
  });
});

describe('POST /v1/account/export failures', () => {
  it('answers 500 export-failed before streaming, logging the error name only', async () => {
    const { app, lines } = await setup({
      rights: { exportArchive: () => Promise.reject(new TypeError('ouder@example.org')) },
    });
    const res = await app.inject({ method: 'POST', url: ACCOUNT_EXPORT_PATH, headers: ORIGIN });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'export-failed' });
    expect(lines).toEqual(['accounts: export failed (TypeError)']);
  });
});

describe('POST /v1/account/delete', () => {
  const del = (app: Awaited<ReturnType<typeof setup>>['app'], body: unknown, headers = ORIGIN) =>
    app.inject({ method: 'POST', url: ACCOUNT_DELETE_PATH, headers, payload: body as object });

  it('deletes after the parent typed their own address, in any case or script', async () => {
    const { app, calls } = await setup();
    // The domain in Unicode matches the stored punycode (S19-5).
    const res = await del(app, { confirmEmail: '  OUDER@bücher.example ' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ deleted: true, confirmationSent: true });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual(['delete:parent-a']);
  });

  it('refuses a missing or different address and deletes nothing', async () => {
    const { app, calls } = await setup();
    for (const body of [{}, { confirmEmail: 'other@example.org' }, { confirmEmail: 42 }]) {
      const res = await del(app, body);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'confirmation-mismatch' });
    }
    expect(calls).toEqual([]);
  });

  it('refuses without login or from another origin', async () => {
    const anon = await setup({ login: null });
    expect((await del(anon.app, { confirmEmail: parent.email })).statusCode).toBe(401);
    const { app, calls } = await setup();
    const res = await del(app, { confirmEmail: parent.email }, { origin: 'https://evil.example' });
    expect(res.statusCode).toBe(403);
    expect(calls).toEqual([]);
  });

  it('deletes with a session created 9 minutes 59 seconds ago', async () => {
    const { app, calls } = await setup({ sessionAgeMs: 9 * 60_000 + 59_000 });
    const res = await del(app, { confirmEmail: parent.email });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual(['delete:parent-a']);
  });

  it('answers 403 fresh-login-required for a session created 10 minutes 1 second ago', async () => {
    const { app, calls, lines } = await setup({ sessionAgeMs: 10 * 60_000 + 1_000 });
    const res = await del(app, { confirmEmail: parent.email });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'fresh-login-required' });
    expect(calls).toEqual([]);
    expect(lines).toEqual([]);
  });

  it('refuses at exactly 10 minutes', async () => {
    const { app, calls } = await setup({ sessionAgeMs: FRESH_LOGIN_MAX_AGE_MS });
    const res = await del(app, { confirmEmail: parent.email });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'fresh-login-required' });
    expect(calls).toEqual([]);
  });

  it('treats a non-finite session createdAt as stale', async () => {
    const calls: string[] = [];
    const app = Fastify();
    registerAccountRoutes(app, {
      service: createFakeAuthService(parent, { sessionCreatedAt: new Date(Number.NaN) }),
      rights: {
        exportArchive: () => Promise.reject(new Error('unused')),
        deleteAccount: (user) => {
          calls.push(`delete:${user.id}`);
          return Promise.resolve({ confirmationSent: true });
        },
        onAccountDeleted: () => undefined,
      },
      publicUrl: PUBLIC_URL,
      log: () => undefined,
      now: () => NOW,
    });
    await app.ready();
    const res = await del(app, { confirmEmail: parent.email });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'fresh-login-required' });
    expect(calls).toEqual([]);
  });

  it('checks the fresh login before the typed address', async () => {
    const { app, calls } = await setup({ sessionAgeMs: 60 * 60_000 });
    for (const body of [{}, { confirmEmail: 'other@example.org' }]) {
      const res = await del(app, body);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'fresh-login-required' });
    }
    expect(calls).toEqual([]);
  });

  it('does not ask a fresh login for the export', async () => {
    const { app, calls } = await setup({ sessionAgeMs: 29 * 24 * 60 * 60_000 });
    const res = await app.inject({ method: 'POST', url: ACCOUNT_EXPORT_PATH, headers: ORIGIN });
    expect(res.statusCode).toBe(200);
    expect(calls).toEqual(['export:parent-a']);
  });

  it('answers 500 with a fixed code when the purge fails, logging the error name only', async () => {
    const { app, lines } = await setup({
      rights: { deleteAccount: () => Promise.reject(new TypeError('ouder@example.org')) },
    });
    const res = await del(app, { confirmEmail: parent.email });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'account-delete-failed' });
    expect(lines).toEqual(['accounts: account deletion failed (TypeError)']);
  });

  it('reports a confirmation email that could not be sent', async () => {
    const { app } = await setup({
      rights: { deleteAccount: () => Promise.resolve({ confirmationSent: false }) },
    });
    const res = await del(app, { confirmEmail: parent.email });
    expect(res.json()).toEqual({ deleted: true, confirmationSent: false });
  });
});

describe('registerAccountUnavailable', () => {
  it('answers 503 without login configured', async () => {
    const app = Fastify();
    registerAccountUnavailable(app);
    const res = await app.inject({ method: 'POST', url: ACCOUNT_EXPORT_PATH, headers: ORIGIN });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'account-unavailable' });
  });
});
