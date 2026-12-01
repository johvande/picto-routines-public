// HTTP routes for the privacy opt-ins (S-21). Uses the AuthService fake and the in-memory
// store; pg-opt-ins.test.ts covers the PostgreSQL store.
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import {
  OPT_IN_TABLE,
  OPT_IN_WORDING_VERSIONS,
  createFakeAuthService,
  memoryAccountsDatabase,
  nonEuOptInReader,
  optInStore,
  registerOptInRoutes,
  type AuthUser,
  type ProviderListing,
} from './index.js';

const PUBLIC_URL = 'http://localhost:5173';
const BASE = '/v1/settings/privacy';
const NON_EU = OPT_IN_WORDING_VERSIONS['non-eu-providers'];
const IMPROVE = OPT_IN_WORDING_VERSIONS['model-improvement'];

const parent = (id: string): AuthUser => ({
  id,
  email: `${id}@example.org`,
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
});

const PROVIDERS: ProviderListing[] = [
  { id: 'self-hosted', region: 'eu', enabled: true },
  { id: 'openai', region: 'non-eu', enabled: false },
];

function setup(user: AuthUser | null = parent('parent-a')) {
  const db = memoryAccountsDatabase();
  const store = optInStore({ kind: 'memory', db });
  const app = Fastify();
  registerOptInRoutes(app, {
    service: createFakeAuthService(user),
    store,
    publicUrl: PUBLIC_URL,
    providers: PROVIDERS,
  });
  return { app, store, db };
}

const origin = { origin: PUBLIC_URL };
const put = (optIn: string, payload: unknown, headers: Record<string, string> = origin) => ({
  method: 'PUT' as const,
  url: `${BASE}/opt-ins/${optIn}`,
  headers,
  payload: payload as Record<string, unknown>,
});
// Revisions as the in-memory store numbers rows: 0 before any, then 1, 2, ...
const grantNonEu = { granted: true, wordingVersion: NON_EU, locale: 'nl', revision: 0 };
const revokeNonEu = { granted: false, wordingVersion: NON_EU, locale: 'en', revision: 1 };

describe('privacy settings routes', () => {
  it('answers 401 without a login', async () => {
    const { app } = setup(null);
    const get = await app.inject({ method: 'GET', url: BASE });
    expect(get.statusCode).toBe(401);
    expect(get.json()).toEqual({ error: 'login-required' });
    const change = await app.inject(put('non-eu-providers', grantNonEu));
    expect(change.statusCode).toBe(401);
  });

  it('shows both opt-ins off by default, with the provider list from the router config', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: BASE });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      optIns: {
        'non-eu-providers': {
          granted: false,
          outdatedGrant: false,
          wordingVersion: NON_EU,
          changedAt: null,
          revision: 0,
        },
        'model-improvement': {
          granted: false,
          outdatedGrant: false,
          wordingVersion: IMPROVE,
          changedAt: null,
          revision: 0,
        },
      },
      providers: PROVIDERS,
    });
  });

  it('tells the parent when a grant no longer counts because the wording changed', async () => {
    const { app, db } = setup();
    await app.inject(put('non-eu-providers', grantNonEu));
    const row = db[OPT_IN_TABLE]?.[0];
    if (row) row['wording_version'] = 'non-eu-providers-draft-0';
    const res = (await app.inject({ method: 'GET', url: BASE })).json();
    expect(res.optIns['non-eu-providers']).toMatchObject({
      granted: false,
      outdatedGrant: true,
      wordingVersion: NON_EU,
    });
  });

  it('grants and revokes one opt-in, separately from the other', async () => {
    const { app } = setup();
    const granted = await app.inject(put('non-eu-providers', grantNonEu));
    expect(granted.statusCode).toBe(200);
    expect(granted.json()).toEqual({
      optIn: {
        granted: true,
        outdatedGrant: false,
        wordingVersion: NON_EU,
        changedAt: expect.any(String),
        revision: 1,
      },
    });
    const after = (await app.inject({ method: 'GET', url: BASE })).json();
    expect(after.optIns['non-eu-providers'].granted).toBe(true);
    expect(after.optIns['model-improvement'].granted).toBe(false);

    const revoked = await app.inject(put('non-eu-providers', revokeNonEu));
    expect(revoked.json().optIn.granted).toBe(false);
  });

  it('a revoke reaches the router reader on its next read', async () => {
    const { app, store } = setup();
    const reader = nonEuOptInReader(store);
    await app.inject(put('non-eu-providers', grantNonEu));
    expect(await reader.nonEuAllowed('parent-a')).toBe(true);
    await app.inject(put('non-eu-providers', revokeNonEu));
    expect(await reader.nonEuAllowed('parent-a')).toBe(false);
  });

  it('refuses a grant to other wording with 409 and the current version', async () => {
    const { app, db } = setup();
    const res = await app.inject(
      put('non-eu-providers', { ...grantNonEu, wordingVersion: 'non-eu-providers-draft-0' }),
    );
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'opt-in-wording-outdated', wordingVersion: NON_EU });
    expect(db[OPT_IN_TABLE] ?? []).toEqual([]);
  });

  it('never refuses a revoke because the wording changed', async () => {
    const { app, db } = setup();
    await app.inject(put('non-eu-providers', grantNonEu));
    const res = await app.inject(
      put('non-eu-providers', { ...revokeNonEu, wordingVersion: 'non-eu-providers-draft-0' }),
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().optIn.granted).toBe(false);
    expect(db[OPT_IN_TABLE]).toHaveLength(2);
    // The revoke is stored under the server's current wording, not the version sent.
    expect(db[OPT_IN_TABLE]?.[1]?.['wording_version']).toBe(NON_EU);
  });

  it('refuses a change sent with a stale revision: 409, the current state, nothing written', async () => {
    const { app, db } = setup();
    await app.inject(put('non-eu-providers', grantNonEu));
    await app.inject(put('non-eu-providers', revokeNonEu));
    // A second tab that still shows the state after the grant (revision 1) grants again.
    const res = await app.inject(
      put('non-eu-providers', { ...grantNonEu, locale: 'en', revision: 1 }),
    );
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: 'opt-in-revision-conflict',
      optIn: {
        granted: false,
        outdatedGrant: false,
        wordingVersion: NON_EU,
        changedAt: expect.any(String),
        revision: 2,
      },
    });
    expect(db[OPT_IN_TABLE]).toHaveLength(2);
    const after = (await app.inject({ method: 'GET', url: BASE })).json();
    expect(after.optIns['non-eu-providers'].granted).toBe(false);
  });

  it('answers 404 for an unknown opt-in', async () => {
    const { app } = setup();
    const res = await app.inject(put('marketing', grantNonEu));
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'opt-in-not-found' });
  });

  it.each([
    ['an extra field', { ...grantNonEu, accountId: 'parent-b' }],
    ['no locale', { granted: true, wordingVersion: NON_EU, revision: 0 }],
    ['no revision', { granted: true, wordingVersion: NON_EU, locale: 'nl' }],
    ['an unknown locale', { ...grantNonEu, locale: 'de' }],
    ['a string for granted', { ...grantNonEu, granted: 'true' }],
  ])('refuses %s with 400 and stores nothing', async (_label, payload) => {
    const { app, db } = setup();
    const res = await app.inject(put('non-eu-providers', payload));
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-opt-in' });
    expect(db[OPT_IN_TABLE] ?? []).toEqual([]);
  });

  it.each([
    ['no Origin header', {}],
    ['a foreign origin', { origin: 'https://evil.example' }],
    ['the literal null origin', { origin: 'null' }],
  ])('refuses a change with %s (403) and stores nothing', async (_label, headers) => {
    const { app, db } = setup();
    const res = await app.inject(put('non-eu-providers', grantNonEu, headers));
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden-origin' });
    expect(db[OPT_IN_TABLE] ?? []).toEqual([]);
  });

  it("changes only the logged-in parent's opt-ins", async () => {
    const db = memoryAccountsDatabase();
    const store = optInStore({ kind: 'memory', db });
    const appFor = (id: string) => {
      const app = Fastify();
      registerOptInRoutes(app, {
        service: createFakeAuthService(parent(id)),
        store,
        publicUrl: PUBLIC_URL,
        providers: PROVIDERS,
      });
      return app;
    };
    await appFor('parent-a').inject(put('non-eu-providers', grantNonEu));
    const b = (await appFor('parent-b').inject({ method: 'GET', url: BASE })).json();
    expect(b.optIns['non-eu-providers'].granted).toBe(false);
  });
});

describe('buildApp without login', () => {
  it('answers 503 on the privacy settings routes', async () => {
    const app = buildApp();
    for (const [method, url] of [
      ['GET', BASE],
      ['PUT', `${BASE}/opt-ins/non-eu-providers`],
    ] as const) {
      const res = await app.inject({ method, url, headers: origin, payload: grantNonEu });
      expect(res.statusCode, `${method} ${url}`).toBe(503);
    }
  });
});
