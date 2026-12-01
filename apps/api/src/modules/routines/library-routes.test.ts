// Routine list, duplicate, delete, history, restore and named snapshots (S-29, DM-03). Uses the
// AuthService fake, the in-memory child and routine version stores and a fake PDF port.
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  CHILD_CONSENT_WORDING_VERSION,
  childProfileStore,
  createFakeAuthService,
  memoryAccountsDatabase,
  routineVersionStore,
  type AuthUser,
  type RoutineVersionStore,
} from '../accounts/index.js';
import {
  registerRoutineRoutes,
  registerRoutinesUnavailable,
  type RoutinePdfsPort,
} from './index.js';

const PUBLIC_URL = 'http://localhost:5173';
const headers = { origin: PUBLIC_URL };
const parent = (id: string): AuthUser => ({
  id,
  email: `${id}@example.org`,
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
});

const PHOTO = '0b6f7d1e-2c3a-4b5c-8d9e-0f1a2b3c4d5e';

const doc = (routineId: string, childId: string, label: string) => ({
  schemaVersion: '1.1.0',
  id: routineId,
  childId,
  title: 'Ochtend',
  locale: 'nl-BE',
  createdAt: '2026-10-01T07:00:00.000Z',
  updatedAt: '2026-10-01T07:00:00.000Z',
  layout: { template: 'vertical-strip', paper: { size: 'A4', orientation: 'portrait' } },
  steps: [
    { id: 's1', conceptId: 'daily.get-up', label, symbol: { kind: 'unresolved' } },
    { id: 's2', conceptId: 'daily.eat', label: 'Eten', symbol: { kind: 'photo', photoId: PHOTO } },
  ],
});

async function setup(
  options: {
    user?: AuthUser;
    pdfs?: RoutinePdfsPort | null;
    versions?: (store: RoutineVersionStore) => RoutineVersionStore;
    /** False: parent-a has not consented to the current wording. */
    consent?: boolean;
  } = {},
) {
  const db = memoryAccountsDatabase();
  const children = childProfileStore({ kind: 'memory', db });
  const child = await children.create('parent-a', { nickname: 'Lukas', ageBand: null });
  if (options.consent !== false) {
    await children.recordConsent('parent-a', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
  }
  const other = await children.create('parent-b', { nickname: 'Mila', ageBand: null });
  await children.recordConsent('parent-b', other.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
  const memory = routineVersionStore({ kind: 'memory', db });
  const versions = options.versions ? options.versions(memory) : memory;
  const routineId = randomUUID();
  const key = { accountId: 'parent-a', childId: child.id, routineId };
  await memory.create(key, doc(routineId, child.id, 'Opstaan'));
  await memory.append(key, 1, doc(routineId, child.id, 'Uit bed'));

  const removed: { key: unknown; routineId: string }[] = [];
  const pdfs: RoutinePdfsPort = {
    find: async () => null,
    save: async () => {
      throw new Error('not used');
    },
    removeRoutinePdfs: async (k, id) => {
      removed.push({ key: k, routineId: id });
      return 1;
    },
  };
  const app = Fastify();
  registerRoutineRoutes(app, {
    service: createFakeAuthService(options.user ?? parent('parent-a')),
    children,
    publicUrl: PUBLIC_URL,
    textLocale: () => true,
    drafts: { create: async () => Promise.reject(new Error('not used')) },
    symbolViews: { describe: async () => [] },
    memory: { remember: async () => undefined, check: async () => undefined },
    symbolUse: { usable: async () => true },
    versions,
    ...(options.pdfs === null ? {} : { pdfs: options.pdfs ?? pdfs }),
  });
  const base = `/v1/children/${child.id}/routines`;
  const url = `${base}/${routineId}`;
  return { app, child, other, children, versions: memory, key, routineId, removed, base, url };
}

describe('GET /v1/children/:childId/routines (S-29)', () => {
  it('lists the child routines with title, latest version, step count and names', async () => {
    const { app, base, versions, key, routineId } = await setup();
    await versions.setName(key, 1, 'schooldagen');
    const res = await app.inject({ method: 'GET', url: base });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.json<{ routines: Record<string, unknown>[] }>();
    expect(body.routines).toHaveLength(1);
    expect(body.routines[0]).toMatchObject({
      id: routineId,
      title: 'Ochtend',
      version: 2,
      versionCount: 2,
      stepCount: 2,
      names: ['schooldagen'],
    });
    expect(typeof body.routines[0]?.['updatedAt']).toBe('string');
    expect(typeof body.routines[0]?.['createdAt']).toBe('string');
  });

  it("answers 404 for another parent's child, through the read guard", async () => {
    const { app, other } = await setup();
    const res = await app.inject({ method: 'GET', url: `/v1/children/${other.id}/routines` });
    expect(res.statusCode).toBe(404);
  });

  it('lists a routine with an unreadable latest version with no title', async () => {
    const { app, base, routineId } = await setup({
      versions: (store) => ({
        ...store,
        list: async (k) =>
          (await store.list(k)).map((r) => ({ ...r, document: { id: r.routineId } })),
      }),
    });
    const res = await app.inject({ method: 'GET', url: base });
    expect(res.json<{ routines: unknown[] }>().routines).toEqual([
      expect.objectContaining({ id: routineId, title: null, stepCount: null }),
    ]);
  });
});

describe('POST .../routines/:routineId/duplicates (S-29)', () => {
  it('copies the latest version into a new routine for the same child as version 1', async () => {
    const { app, url, child, versions, key } = await setup();
    const res = await app.inject({ method: 'POST', url: `${url}/duplicates`, headers });
    expect(res.statusCode).toBe(201);
    const { id, version } = res.json<{ id: string; version: number }>();
    expect(version).toBe(1);
    expect(id).not.toBe(key.routineId);
    const copy = await versions.latest({ ...key, routineId: id });
    expect(copy?.version).toBe(1);
    const copied = copy?.document as ReturnType<typeof doc>;
    expect(copied.id).toBe(id);
    expect(copied.childId).toBe(child.id);
    expect(copied.steps.map((s) => s.label)).toEqual(['Uit bed', 'Eten']);
    // A photo step keeps its photo (same child).
    expect(copied.steps[1]?.symbol).toEqual({ kind: 'photo', photoId: PHOTO });
    expect(copied.createdAt).not.toBe('2026-10-01T07:00:00.000Z');
    expect(copied.updatedAt).toBe(copied.createdAt);
  });

  it('copies no snapshot names, and the source keeps its names', async () => {
    const { app, url, versions, key } = await setup();
    expect(await versions.setName(key, 2, 'vakantie')).toBe('ok');
    const res = await app.inject({ method: 'POST', url: `${url}/duplicates`, headers });
    const { id } = res.json<{ id: string }>();
    const copy = await versions.history({ ...key, routineId: id });
    expect(copy?.map((v) => v.name)).toEqual([null]);
    expect((await versions.history(key))?.map((v) => v.name)).toEqual(['vakantie', null]);
  });

  it('answers 400 FST_ERR_CTP_EMPTY_JSON_BODY for a JSON content type with no body', async () => {
    const { app, url } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: `${url}/duplicates`,
      headers: { ...headers, 'content-type': 'application/json' },
      payload: '',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'FST_ERR_CTP_EMPTY_JSON_BODY' });
  });

  it('answers 201 for the request the web client sends: no content type, no body', async () => {
    const { app, url } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: `${url}/duplicates`,
      headers: { ...headers, accept: 'application/json' },
    });
    expect(res.statusCode).toBe(201);
  });

  it('needs the Origin check like every change', async () => {
    const { app, url } = await setup();
    const res = await app.inject({ method: 'POST', url: `${url}/duplicates` });
    expect(res.statusCode).toBe(403);
  });

  it("answers 404 for another parent's routine", async () => {
    const { app, url } = await setup({ user: parent('parent-b') });
    const res = await app.inject({ method: 'POST', url: `${url}/duplicates`, headers });
    expect(res.statusCode).toBe(404);
  });

  it('answers 500 routine-unreadable for an unreadable latest version', async () => {
    const { app, url } = await setup({
      versions: (store) => ({
        ...store,
        latest: async () => ({ version: 2, document: { id: 'x' } }),
      }),
    });
    const res = await app.inject({ method: 'POST', url: `${url}/duplicates`, headers });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'routine-unreadable' });
  });
});

describe('DELETE .../routines/:routineId (S-29)', () => {
  it('deletes the stored PDFs of the routine first, then every version', async () => {
    const order: string[] = [];
    const { app, url, versions, key, removed } = await setup({
      versions: (store) => ({
        ...store,
        remove: async (k) => (order.push('versions'), store.remove(k)),
      }),
      pdfs: {
        find: async () => null,
        save: async () => Promise.reject(new Error('not used')),
        removeRoutinePdfs: async () => (order.push('pdfs'), 2),
      },
    });
    const res = await app.inject({ method: 'DELETE', url, headers });
    expect(res.statusCode).toBe(204);
    expect(order).toEqual(['pdfs', 'versions']);
    expect(await versions.latest(key)).toBeNull();
    expect(removed).toEqual([]);
  });

  it('passes the parent child key and routine ID to the PDF service', async () => {
    const { app, url, key, removed } = await setup();
    await app.inject({ method: 'DELETE', url, headers });
    expect(removed).toEqual([
      { key: { accountId: 'parent-a', childId: key.childId }, routineId: key.routineId },
    ]);
  });

  it('keeps every version when a PDF delete fails, so the delete can run again', async () => {
    const { app, url, versions, key } = await setup({
      pdfs: {
        find: async () => null,
        save: async () => Promise.reject(new Error('not used')),
        removeRoutinePdfs: async () => Promise.reject(new Error('bucket down')),
      },
    });
    const res = await app.inject({ method: 'DELETE', url, headers });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'delete-failed' });
    expect((await versions.latest(key))?.version).toBe(2);
  });

  it('deletes the versions without a PDF service (no bucket, so no stored PDFs)', async () => {
    const { app, url, versions, key } = await setup({ pdfs: null });
    expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(204);
    expect(await versions.latest(key)).toBeNull();
  });

  it("answers 404 for another parent's routine and deletes nothing", async () => {
    const { app, url, versions, key, removed } = await setup({ user: parent('parent-b') });
    const res = await app.inject({ method: 'DELETE', url, headers });
    expect(res.statusCode).toBe(404);
    expect(removed).toEqual([]);
    expect((await versions.latest(key))?.version).toBe(2);
  });

  it('checks that the routine exists without loading its history', async () => {
    const { app, url, versions, key } = await setup({
      versions: (store) => ({
        ...store,
        history: () => Promise.reject(new Error('history not needed')),
      }),
    });
    expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(204);
    expect(await versions.latest(key)).toBeNull();
  });

  it('answers 404 routine-not-found for an unknown routine', async () => {
    const { app, base } = await setup();
    const res = await app.inject({ method: 'DELETE', url: `${base}/${randomUUID()}`, headers });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'routine-not-found' });
  });
});

describe('GET .../routines/:routineId/versions (S-29)', () => {
  it('answers every version newest first with time, step count and name', async () => {
    const { app, url, versions, key } = await setup();
    await versions.setName(key, 1, 'vakantie');
    const res = await app.inject({ method: 'GET', url: `${url}/versions` });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ title: string; versions: Record<string, unknown>[] }>();
    expect(body.title).toBe('Ochtend');
    expect(body.versions.map((v) => [v['version'], v['name'], v['stepCount']])).toEqual([
      [2, null, 2],
      [1, 'vakantie', 2],
    ]);
    expect(typeof body.versions[0]?.['savedAt']).toBe('string');
  });

  it("answers 404 for another parent's routine", async () => {
    const { app, url } = await setup({ user: parent('parent-b') });
    expect((await app.inject({ method: 'GET', url: `${url}/versions` })).statusCode).toBe(404);
  });
});

describe('POST .../versions/:version/restore (S-29)', () => {
  it('stores the old version as a new latest version, history stays append-only', async () => {
    const { app, url, versions, key } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: `${url}/versions/1/restore`,
      headers,
      payload: { baseVersion: 2 },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({ version: 3, restoredFrom: 1 });
    const history = (await versions.history(key)) ?? [];
    expect(history.map((v) => v.version)).toEqual([3, 2, 1]);
    const restored = history[0]?.document as ReturnType<typeof doc>;
    expect(restored.steps[0]?.label).toBe('Opstaan');
    expect(restored.updatedAt).not.toBe('2026-10-01T07:00:00.000Z');
    expect((history[2]?.document as ReturnType<typeof doc>).steps[0]?.label).toBe('Opstaan');
  });

  it('keeps the schemaVersion of a restored 1.0.0 version (S29-5)', async () => {
    const { app, base, versions, child } = await setup();
    const routineId = randomUUID();
    const key = { accountId: 'parent-a', childId: child.id, routineId };
    await versions.create(key, { ...doc(routineId, child.id, 'Opstaan'), schemaVersion: '1.0.0' });
    await versions.append(key, 1, doc(routineId, child.id, 'Uit bed'));
    const res = await app.inject({
      method: 'POST',
      url: `${base}/${routineId}/versions/1/restore`,
      headers,
      payload: { baseVersion: 2 },
    });
    expect(res.json()).toEqual({ version: 3, restoredFrom: 1 });
    const restored = (await versions.history(key))?.[0];
    expect(restored?.version).toBe(3);
    expect((restored?.document as ReturnType<typeof doc>).schemaVersion).toBe('1.0.0');
  });

  it('restores the latest version too (a new version with the same steps)', async () => {
    const { app, url } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: `${url}/versions/2/restore`,
      headers,
      payload: { baseVersion: 2 },
    });
    expect(res.json()).toEqual({ version: 3, restoredFrom: 2 });
  });

  it('answers 409 with the latest version when the screen is behind', async () => {
    const { app, url } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: `${url}/versions/1/restore`,
      headers,
      payload: { baseVersion: 1 },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'version-conflict', version: 2 });
  });

  it('answers 404 version-not-found for an unknown version', async () => {
    const { app, url } = await setup();
    const res = await app.inject({
      method: 'POST',
      url: `${url}/versions/9/restore`,
      headers,
      payload: { baseVersion: 2 },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'version-not-found' });
  });

  it('answers 400 for a bad version or body', async () => {
    const { app, url } = await setup();
    for (const [path, payload] of [
      ['0', { baseVersion: 2 }],
      ['x', { baseVersion: 2 }],
      ['1', { baseVersion: '2' }],
      ['1', { baseVersion: 2, extra: true }],
    ] as const) {
      const res = await app.inject({
        method: 'POST',
        url: `${url}/versions/${path}/restore`,
        headers,
        payload,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  it("answers 404 for another parent's routine", async () => {
    const { app, url } = await setup({ user: parent('parent-b') });
    const res = await app.inject({
      method: 'POST',
      url: `${url}/versions/1/restore`,
      headers,
      payload: { baseVersion: 2 },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('PUT and DELETE .../versions/:version/name (S-29)', () => {
  const put = (app: Awaited<ReturnType<typeof setup>>['app'], url: string, payload: unknown) =>
    app.inject({ method: 'PUT', url, headers, payload: payload as Record<string, unknown> });

  it('names a version, NFC and trimmed', async () => {
    const { app, url, versions, key } = await setup();
    const res = await put(app, `${url}/versions/1/name`, { name: '  vakántie ' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ version: 1, name: 'vakántie' });
    expect((await versions.history(key))?.[1]?.name).toBe('vakántie');
  });

  it('refuses a name another version of the routine has', async () => {
    const { app, url } = await setup();
    await put(app, `${url}/versions/1/name`, { name: 'schooldagen' });
    const res = await put(app, `${url}/versions/2/name`, { name: 'schooldagen' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'snapshot-name-taken' });
  });

  it('refuses an empty, too long or control-character name, without echoing it', async () => {
    const { app, url } = await setup();
    for (const name of ['   ', 'é'.repeat(81), 'a\u0007b', 42]) {
      const res = await put(app, `${url}/versions/1/name`, { name });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'invalid-name' });
    }
    expect((await put(app, `${url}/versions/1/name`, { name: 'é'.repeat(80) })).statusCode).toBe(
      200,
    );
  });

  it("answers 404 for an unknown version or another parent's routine", async () => {
    const { app, url } = await setup();
    expect((await put(app, `${url}/versions/9/name`, { name: 'x' })).statusCode).toBe(404);
    const b = await setup({ user: parent('parent-b') });
    expect((await put(b.app, `${b.url}/versions/1/name`, { name: 'x' })).statusCode).toBe(404);
  });

  it('removes a name', async () => {
    const { app, url, versions, key } = await setup();
    await versions.setName(key, 1, 'vakantie');
    const res = await app.inject({ method: 'DELETE', url: `${url}/versions/1/name`, headers });
    expect(res.statusCode).toBe(204);
    expect((await versions.history(key))?.[1]?.name).toBeNull();
    const again = await app.inject({ method: 'DELETE', url: `${url}/versions/1/name`, headers });
    expect(again.statusCode).toBe(404);
  });

  it('needs the Origin check', async () => {
    const { app, url } = await setup();
    const res = await app.inject({
      method: 'PUT',
      url: `${url}/versions/1/name`,
      payload: { name: 'x' },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('another child of the same parent (S-29)', () => {
  it("answers 404 for a routine requested under a sibling's path and changes nothing", async () => {
    const { app, children, versions, key, routineId, removed } = await setup();
    const sibling = await children.create('parent-a', { nickname: 'Mila', ageBand: null });
    await children.recordConsent('parent-a', sibling.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    await versions.setName(key, 1, 'vakantie');
    const base = `/v1/children/${sibling.id}/routines`;
    const url = `${base}/${routineId}`;

    const list = await app.inject({ method: 'GET', url: base });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toEqual({ routines: [] });
    const answers = [
      await app.inject({ method: 'GET', url: `${url}/versions` }),
      await app.inject({ method: 'POST', url: `${url}/duplicates`, headers }),
      await app.inject({
        method: 'POST',
        url: `${url}/versions/1/restore`,
        headers,
        payload: { baseVersion: 2 },
      }),
      await app.inject({
        method: 'PUT',
        url: `${url}/versions/2/name`,
        headers,
        payload: { name: 'x' },
      }),
      await app.inject({ method: 'DELETE', url: `${url}/versions/1/name`, headers }),
      await app.inject({ method: 'DELETE', url, headers }),
    ];
    expect(answers.map((r) => r.statusCode)).toEqual([404, 404, 404, 404, 404, 404]);

    expect(removed).toEqual([]);
    expect((await versions.history(key))?.map((v) => [v.version, v.name])).toEqual([
      [2, null],
      [1, 'vakantie'],
    ]);
    expect(await versions.list({ accountId: 'parent-a', childId: sibling.id })).toEqual([]);
    expect(await versions.list({ accountId: 'parent-a', childId: key.childId })).toHaveLength(1);
  });
});

describe('consent to the current wording (S-29, PRV-05)', () => {
  it('lists, shows history and deletes without it, like photos and stored PDFs', async () => {
    const { app, base, url, versions, key } = await setup({ consent: false });
    expect((await app.inject({ method: 'GET', url: base })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `${url}/versions` })).statusCode).toBe(200);
    await versions.setName(key, 1, 'vakantie');
    const unname = await app.inject({ method: 'DELETE', url: `${url}/versions/1/name`, headers });
    expect(unname.statusCode).toBe(204);
    expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(204);
  });

  it('needs it to duplicate, restore or name', async () => {
    const { app, url } = await setup({ consent: false });
    const answers = await Promise.all([
      app.inject({ method: 'POST', url: `${url}/duplicates`, headers }),
      app.inject({
        method: 'POST',
        url: `${url}/versions/1/restore`,
        headers,
        payload: { baseVersion: 2 },
      }),
      app.inject({ method: 'PUT', url: `${url}/versions/1/name`, headers, payload: { name: 'x' } }),
    ]);
    expect(answers.map((r) => r.statusCode)).toEqual([403, 403, 403]);
  });

  it('keeps the Origin check on deletes', async () => {
    const { app, url } = await setup({ consent: false });
    expect((await app.inject({ method: 'DELETE', url })).statusCode).toBe(403);
  });
});

describe('a routine whose latest version is unreadable (S-29)', () => {
  it('can still be deleted', async () => {
    const { app, url, versions, key } = await setup({
      versions: (store) => ({
        ...store,
        latest: () => Promise.reject(new Error('routine-unreadable')),
      }),
    });
    expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(204);
    expect(await versions.history(key)).toBeNull();
  });
});

describe('without the pipeline (S-29)', () => {
  it('answers 503 on every new route', async () => {
    const app = Fastify();
    registerRoutinesUnavailable(app);
    const id = randomUUID();
    const base = `/v1/children/${id}/routines`;
    for (const [method, url] of [
      ['GET', base],
      ['DELETE', `${base}/${id}`],
      ['POST', `${base}/${id}/duplicates`],
      ['GET', `${base}/${id}/versions`],
      ['POST', `${base}/${id}/versions/1/restore`],
      ['PUT', `${base}/${id}/versions/1/name`],
      ['DELETE', `${base}/${id}/versions/1/name`],
    ] as const) {
      expect((await app.inject({ method, url })).statusCode).toBe(503);
    }
  });
});
