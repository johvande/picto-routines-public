// Routine list, history, delete and named snapshots in the in-memory store (S-29, DM-03):
// routines per child with their latest version, every version newest first with its name,
// one name per version and unique per routine, deleted with the routine, the child and the
// account, and part of export-my-data. pg-routine-versions.test.ts runs the same checks
// against PostgreSQL.
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  childProfileStore,
  exportAccountAuthData,
  memoryAccountsDatabase,
  routineVersionStore,
} from './index.js';

const doc = (routineId: string, childId: string, label: string) => ({
  schemaVersion: '1.1.0',
  id: routineId,
  childId,
  title: 'Ochtend',
  locale: 'nl-BE',
  steps: [{ id: 's1', conceptId: 'daily.get-up', label, symbol: { kind: 'unresolved' } }],
  layout: { template: 'vertical-strip', paper: { size: 'A4', orientation: 'portrait' } },
});

async function setup() {
  const db = memoryAccountsDatabase();
  const database = { kind: 'memory' as const, db };
  const children = childProfileStore(database);
  const store = routineVersionStore(database);
  const child = await children.create('parent-a', { nickname: 'Lukas', ageBand: null });
  const routineId = randomUUID();
  const key = { accountId: 'parent-a', childId: child.id, routineId };
  await store.create(key, doc(routineId, child.id, 'Opstaan'));
  await store.append(key, 1, doc(routineId, child.id, 'Uit bed'));
  return { db, database, children, store, child, routineId, key };
}

describe('routine library (memory)', () => {
  it('lists the routines of one child with the latest version and the names', async () => {
    const { store, key, child, routineId } = await setup();
    await store.setName(key, 1, 'schooldagen');
    const second = randomUUID();
    // A later time, so the order does not depend on two writes in the same millisecond.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 60_000);
    await store.create({ ...key, routineId: second }, doc(second, child.id, 'Eten'));
    vi.useRealTimers();
    const list = await store.list({ accountId: 'parent-a', childId: child.id });
    expect(list.map((r) => r.routineId)).toEqual([second, routineId]);
    const first = list.find((r) => r.routineId === routineId);
    expect(first).toMatchObject({ version: 2, versionCount: 2, names: ['schooldagen'] });
    expect(first?.document).toEqual(doc(routineId, child.id, 'Uit bed'));
    expect(first?.createdAt).toBeInstanceOf(Date);
  });

  it("lists nothing for another parent's child", async () => {
    const { store, child } = await setup();
    expect(await store.list({ accountId: 'parent-b', childId: child.id })).toEqual([]);
  });

  it('answers every version newest first with its name, and one version by number', async () => {
    const { store, key, child, routineId } = await setup();
    await store.setName(key, 1, 'vakantie');
    const history = await store.history(key);
    expect(history?.map((v) => [v.version, v.name])).toEqual([
      [2, null],
      [1, 'vakantie'],
    ]);
    expect(history?.[1]?.document).toEqual(doc(routineId, child.id, 'Opstaan'));
    expect(await store.version(key, 1)).toEqual({
      version: 1,
      document: doc(routineId, child.id, 'Opstaan'),
    });
    expect(await store.version(key, 9)).toBeNull();
    expect(await store.history({ ...key, accountId: 'parent-b' })).toBeNull();
    expect(await store.version({ ...key, accountId: 'parent-b' }, 1)).toBeNull();
  });

  it('keeps one name per version, replaces it, and refuses a name another version has', async () => {
    const { store, key } = await setup();
    expect(await store.setName(key, 1, 'schooldagen')).toBe('ok');
    expect(await store.setName(key, 1, 'vakantie')).toBe('ok');
    expect(await store.setName(key, 2, 'vakantie')).toBe('name-taken');
    expect(await store.setName(key, 1, 'vakantie')).toBe('ok');
    expect(await store.setName(key, 7, 'x')).toBe('not-found');
    expect(await store.setName({ ...key, accountId: 'parent-b' }, 1, 'x')).toBe('not-found');
    expect((await store.history(key))?.map((v) => v.name)).toEqual([null, 'vakantie']);
  });

  it('removes a name', async () => {
    const { store, key } = await setup();
    await store.setName(key, 1, 'schooldagen');
    expect(await store.clearName({ ...key, accountId: 'parent-b' }, 1)).toBe(false);
    expect(await store.clearName(key, 1)).toBe(true);
    expect(await store.clearName(key, 1)).toBe(false);
    expect((await store.history(key))?.map((v) => v.name)).toEqual([null, null]);
  });

  it('deletes a routine with every version and name, only for its own parent', async () => {
    const { store, key, db } = await setup();
    await store.setName(key, 1, 'schooldagen');
    expect(await store.remove({ ...key, accountId: 'parent-b' })).toBe(false);
    expect(await store.remove(key)).toBe(true);
    expect(await store.latest(key)).toBeNull();
    expect(db['routine_snapshots']).toEqual([]);
    expect(await store.remove(key)).toBe(false);
  });

  it('tells whether a routine exists, only for the own parent and child', async () => {
    const { store, key, children } = await setup();
    const sibling = await children.create('parent-a', { nickname: 'Mila', ageBand: null });
    expect(await store.exists(key)).toBe(true);
    expect(await store.exists({ ...key, accountId: 'parent-b' })).toBe(false);
    expect(await store.exists({ ...key, childId: sibling.id })).toBe(false);
    expect(await store.exists({ ...key, routineId: randomUUID() })).toBe(false);
    await store.remove(key);
    expect(await store.exists(key)).toBe(false);
  });

  it('deletes the names with the child', async () => {
    const { store, key, children, child, db } = await setup();
    await store.setName(key, 1, 'schooldagen');
    await children.remove('parent-a', child.id);
    expect(db['routine_snapshots']).toEqual([]);
  });

  it('exports the name of a named version', async () => {
    const { store, key, database, db } = await setup();
    db['auth_user'] = [{ id: 'parent-a', email: 'a@example.org', createdAt: new Date(0) }];
    await store.setName(key, 1, 'schooldagen');
    const out = await exportAccountAuthData(database, 'parent-a');
    expect(out).not.toBeNull();
    const versions = out?.children[0]?.routines[0]?.versions ?? [];
    expect(versions.map((v) => [v.version, v.name])).toEqual([
      [1, 'schooldagen'],
      [2, undefined],
    ]);
  });
});
