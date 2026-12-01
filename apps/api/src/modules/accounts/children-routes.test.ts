// HTTP routes for child profiles and the routine consent gate (S-20). Uses the AuthService
// fake and the in-memory store; pg-children.test.ts covers the PostgreSQL store.
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import {
  CHILD_CONSENT_WORDING_VERSION,
  childProfileStore,
  createFakeAuthService,
  memoryAccountsDatabase,
  registerChildRoutes,
  routineConsentGuard,
  type AuthUser,
} from './index.js';

const PUBLIC_URL = 'http://localhost:5173';
const parent = (id: string): AuthUser => ({
  id,
  email: `${id}@example.org`,
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
});

function setup(user: AuthUser | null = parent('parent-a')) {
  const db = memoryAccountsDatabase();
  const store = childProfileStore({ kind: 'memory', db });
  const app = Fastify();
  registerChildRoutes(app, {
    service: createFakeAuthService(user),
    store,
    publicUrl: PUBLIC_URL,
  });
  return { app, store, db };
}

const json = { origin: PUBLIC_URL };
const consentBody = { wordingVersion: CHILD_CONSENT_WORDING_VERSION, locale: 'nl' };

describe('child profile routes', () => {
  it('answers 401 without a login', async () => {
    const { app } = setup(null);
    for (const [method, url] of [
      ['GET', '/v1/children'],
      ['POST', '/v1/children'],
      ['GET', '/v1/children/x'],
      ['DELETE', '/v1/children/x'],
      ['POST', '/v1/children/x/consent'],
    ] as const) {
      const res = await app.inject({ method, url, headers: json, payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
      expect(res.json()).toEqual({ error: 'login-required' });
    }
  });

  it('creates a child with nickname and optional age band, and lists it', async () => {
    const { app } = setup();
    const created = await app.inject({
      method: 'POST',
      url: '/v1/children',
      headers: json,
      payload: { nickname: '  Lukas ', ageBand: '6-8' },
    });
    expect(created.statusCode).toBe(201);
    const child = created.json().child;
    expect(child).toEqual({
      id: expect.any(String),
      nickname: 'Lukas',
      ageBand: '6-8',
      consent: { given: false, wordingVersion: CHILD_CONSENT_WORDING_VERSION },
    });
    const list = await app.inject({ method: 'GET', url: '/v1/children' });
    expect(list.json()).toEqual({ children: [child] });
    const one = await app.inject({ method: 'GET', url: `/v1/children/${child.id}` });
    expect(one.json()).toEqual({ child });
  });

  it.each([
    ['a diagnosis field', { nickname: 'Lukas', diagnosis: 'x' }],
    ['a birth date', { nickname: 'Lukas', birthDate: '2019-01-01' }],
    ['an empty nickname', { nickname: ' ' }],
    ['a 41-character nickname', { nickname: 'a'.repeat(41) }],
    ['an unknown age band', { nickname: 'Lukas', ageBand: '8' }],
    ['a nickname with a right-to-left override', { nickname: 'Lu\u202Ekas' }],
    ['a nickname with a leading isolate', { nickname: '\u2066Lukas' }],
    ['a zero-width space as nickname', { nickname: '\u200B' }],
  ])('refuses %s with 400 and stores nothing', async (_label, payload) => {
    const { app, db } = setup();
    const res = await app.inject({ method: 'POST', url: '/v1/children', headers: json, payload });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-child' });
    expect(db['child_profiles'] ?? []).toEqual([]);
  });

  it.each(['Ζωή', 'Лукас', 'Zoë'])('accepts the nickname %s', async (nickname) => {
    const { app } = setup();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/children',
      headers: json,
      payload: { nickname },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().child.nickname).toBe(nickname);
  });

  it('answers 400, not 500, when a database check refuses the child', async () => {
    const { store } = setup();
    const app = Fastify();
    const checkViolation = Object.assign(new Error('check'), { code: '23514' });
    registerChildRoutes(app, {
      service: createFakeAuthService(parent('parent-a')),
      store: { ...store, create: () => Promise.reject(checkViolation) },
      publicUrl: PUBLIC_URL,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/children',
      headers: json,
      payload: { nickname: 'Lukas' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-child' });
  });

  it.each([
    ['another origin', { origin: 'https://evil.example' }],
    ['no Origin header', {}],
    ['the public URL with a path', { origin: `${PUBLIC_URL}/` }],
    ['the public origin over https', { origin: 'https://localhost:5173' }],
  ])('refuses a state change from %s (403)', async (_label, headers) => {
    const { app, store } = setup();
    const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
    for (const [method, url] of [
      ['POST', '/v1/children'],
      ['DELETE', `/v1/children/${child.id}`],
      ['POST', `/v1/children/${child.id}/consent`],
    ] as const) {
      const res = await app.inject({
        method,
        url,
        headers,
        payload: { nickname: 'X', ...consentBody },
      });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json()).toEqual({ error: 'forbidden-origin' });
    }
    expect(await store.list('parent-a')).toHaveLength(1);
    expect((await store.get('parent-a', child.id))?.consentGiven).toBe(false);
  });

  it('reads children without an Origin header (GET is not a state change)', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/v1/children' });
    expect(res.statusCode).toBe(200);
  });

  it("hides another parent's child: 404 on get, delete and consent", async () => {
    const { app, store } = setup(parent('parent-b'));
    const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
    expect((await app.inject({ method: 'GET', url: '/v1/children' })).json()).toEqual({
      children: [],
    });
    for (const [method, url] of [
      ['GET', `/v1/children/${child.id}`],
      ['DELETE', `/v1/children/${child.id}`],
      ['POST', `/v1/children/${child.id}/consent`],
      ['GET', '/v1/children/not-a-uuid'],
    ] as const) {
      const res = await app.inject({
        method,
        url,
        headers: json,
        payload: consentBody,
      });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
      expect(res.json()).toEqual({ error: 'child-not-found' });
    }
    expect(await store.get('parent-a', child.id)).not.toBeNull();
  });

  it('deletes a child', async () => {
    const { app, store } = setup();
    const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
    const res = await app.inject({
      method: 'DELETE',
      url: `/v1/children/${child.id}`,
      headers: json,
    });
    expect(res.statusCode).toBe(204);
    expect(await store.list('parent-a')).toEqual([]);
  });

  describe('consent (PRV-02)', () => {
    it('stores the consent with the current wording version and time', async () => {
      const { app, store, db } = setup();
      const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
      const res = await app.inject({
        method: 'POST',
        url: `/v1/children/${child.id}/consent`,
        headers: json,
        payload: consentBody,
      });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({
        consent: {
          wordingVersion: CHILD_CONSENT_WORDING_VERSION,
          locale: 'nl',
          givenAt: expect.any(String),
        },
      });
      expect(db['child_consents']).toEqual([
        expect.objectContaining({
          child_id: child.id,
          account_id: 'parent-a',
          wording_version: CHILD_CONSENT_WORDING_VERSION,
          locale: 'nl',
          given_at: expect.any(Date),
        }),
      ]);
      const after = await app.inject({ method: 'GET', url: `/v1/children/${child.id}` });
      expect(after.json().child.consent.given).toBe(true);
    });

    it('stores the language of the wording shown (en)', async () => {
      const { app, store, db } = setup();
      const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
      const res = await app.inject({
        method: 'POST',
        url: `/v1/children/${child.id}/consent`,
        headers: json,
        payload: { ...consentBody, locale: 'en' },
      });
      expect(res.statusCode).toBe(201);
      expect(db['child_consents']).toEqual([expect.objectContaining({ locale: 'en' })]);
    });

    it('refuses consent to wording the parent did not see (outdated version)', async () => {
      const { app, store, db } = setup();
      const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
      const res = await app.inject({
        method: 'POST',
        url: `/v1/children/${child.id}/consent`,
        headers: json,
        payload: { ...consentBody, wordingVersion: 'child-consent-draft-0' },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({
        error: 'consent-wording-outdated',
        wordingVersion: CHILD_CONSENT_WORDING_VERSION,
      });
      expect(db['child_consents'] ?? []).toEqual([]);
    });

    it.each([
      ['no body', undefined],
      ['no version', {}],
      ['extra fields', { ...consentBody, note: 'x' }],
      ['no locale', { wordingVersion: CHILD_CONSENT_WORDING_VERSION }],
      ['a locale without consent wording', { ...consentBody, locale: 'de' }],
      ['a region locale', { ...consentBody, locale: 'nl-BE' }],
    ])('refuses %s with 400', async (_label, payload) => {
      const { app, store } = setup();
      const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
      const res = await app.inject({
        method: 'POST',
        url: `/v1/children/${child.id}/consent`,
        headers: json,
        ...(payload === undefined ? {} : { payload }),
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid-consent' });
    });
  });
});

describe('routineConsentGuard (PRV-02 gate for the routines module)', () => {
  // Stands in for the routine creation route of the routines module (S-22).
  function routinesApp(user: AuthUser | null = parent('parent-a')) {
    const { app, store } = setup(user);
    let created = 0;
    app.post(
      '/v1/children/:childId/routines',
      { preHandler: routineConsentGuard(createFakeAuthService(user), store, PUBLIC_URL) },
      async (_request, reply) => {
        created += 1;
        return reply.code(201).send({ status: true });
      },
    );
    return { app, store, created: () => created };
  }

  it('refuses a routine for a child without consent (403) and runs no handler', async () => {
    const { app, store, created } = routinesApp();
    const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
    const res = await app.inject({
      method: 'POST',
      url: `/v1/children/${child.id}/routines`,
      headers: json,
      payload: {},
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'consent-required' });
    expect(created()).toBe(0);
  });

  it.each([
    ['another origin', { origin: 'https://evil.example' }],
    ['no Origin header', {}],
  ])('refuses a routine from %s (403) even with consent', async (_label, headers) => {
    const { app, store, created } = routinesApp();
    const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
    await store.recordConsent('parent-a', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    const res = await app.inject({
      method: 'POST',
      url: `/v1/children/${child.id}/routines`,
      headers,
      payload: {},
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden-origin' });
    expect(created()).toBe(0);
  });

  it('allows a routine once consent to the current wording is stored', async () => {
    const { app, store, created } = routinesApp();
    const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
    await store.recordConsent('parent-a', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    const res = await app.inject({
      method: 'POST',
      url: `/v1/children/${child.id}/routines`,
      headers: json,
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    expect(created()).toBe(1);
  });

  it("answers 404 for another parent's child and 401 without a login", async () => {
    const other = routinesApp(parent('parent-b'));
    const child = await other.store.create('parent-a', { nickname: 'Lukas', ageBand: null });
    await other.store.recordConsent('parent-a', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    const res = await other.app.inject({
      method: 'POST',
      url: `/v1/children/${child.id}/routines`,
      headers: json,
      payload: {},
    });
    expect(res.statusCode).toBe(404);
    const nobody = routinesApp(null);
    const anon = await nobody.app.inject({
      method: 'POST',
      url: `/v1/children/${child.id}/routines`,
      headers: json,
      payload: {},
    });
    expect(anon.statusCode).toBe(401);
    expect(other.created() + nobody.created()).toBe(0);
  });
});

describe('child deletion with photos (S-26)', () => {
  type Key = { accountId: string; childId: string };
  function withPhotos(deleteChildFiles: (key: Key) => Promise<void>) {
    const db = memoryAccountsDatabase();
    const store = childProfileStore({ kind: 'memory', db });
    const app = Fastify();
    registerChildRoutes(app, {
      service: createFakeAuthService(parent('parent-a')),
      store,
      publicUrl: PUBLIC_URL,
      photos: { deleteChildFiles },
    });
    return { app, store };
  }
  const del = (app: ReturnType<typeof Fastify>, childId: string) =>
    app.inject({ method: 'DELETE', url: `/v1/children/${childId}`, headers: json });

  it('deletes the child photo files before the child', async () => {
    const deleted: unknown[] = [];
    const { app, store } = withPhotos(async (key) => {
      deleted.push({ ...key, childStillThere: (await store.list('parent-a')).length === 1 });
    });
    const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
    expect((await del(app, child.id)).statusCode).toBe(204);
    expect(deleted).toEqual([{ accountId: 'parent-a', childId: child.id, childStillThere: true }]);
    expect(await store.list('parent-a')).toEqual([]);
  });

  it('keeps the child when its photo files cannot be deleted', async () => {
    const { app, store } = withPhotos(() => Promise.reject(new Error('bucket down')));
    const child = await store.create('parent-a', { nickname: 'Lukas', ageBand: null });
    const res = await del(app, child.id);
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'delete-failed' });
    expect(await store.list('parent-a')).toHaveLength(1);
  });

  it('touches no files for another parent child', async () => {
    const calls: Key[] = [];
    const { app, store } = withPhotos(async (key) => {
      calls.push(key);
    });
    const other = await store.create('parent-b', { nickname: 'Mila', ageBand: null });
    expect((await del(app, other.id)).statusCode).toBe(404);
    expect(calls).toEqual([]);
  });
});

describe('without login configured', () => {
  it('answers 503 on the child routes', async () => {
    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/v1/children' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'login-unavailable' });
  });
});
