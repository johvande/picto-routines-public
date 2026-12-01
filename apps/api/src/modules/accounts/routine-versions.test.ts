// Routine versions in the in-memory store (S-23, DM-03): one row per version, only for the
// parent's own child, appended only on the latest version, deleted with the child and part of
// export-my-data. pg-routine-versions.test.ts runs the same checks against PostgreSQL.
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import {
  ChildNotFoundError,
  ROUTINE_VERSIONS_TABLE,
  RoutineExistsError,
  RoutineUnreadableError,
  childProfileStore,
  exportAccountAuthData,
  memoryAccountsDatabase,
  routineVersionStore,
} from './index.js';

const doc = (routineId: string, childId: string, label: string) => ({
  schemaVersion: '1.0.0',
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
  const other = await children.create('parent-b', { nickname: 'Mila', ageBand: null });
  const routineId = randomUUID();
  const key = { accountId: 'parent-a', childId: child.id, routineId };
  return { db, database, children, store, child, other, routineId, key };
}

describe('routineVersionStore (memory)', () => {
  it('stores version 1 and reads it back as the latest', async () => {
    const { store, key, child, routineId } = await setup();
    await store.create(key, doc(routineId, child.id, 'Opstaan'));
    expect(await store.latest(key)).toEqual({
      version: 1,
      document: doc(routineId, child.id, 'Opstaan'),
    });
  });

  it('appends the next version on the latest one', async () => {
    const { store, key, child, routineId } = await setup();
    await store.create(key, doc(routineId, child.id, 'Opstaan'));
    expect(await store.append(key, 1, doc(routineId, child.id, 'Uit bed'))).toBe(2);
    expect(await store.append(key, 2, doc(routineId, child.id, 'Wakker'))).toBe(3);
    expect((await store.latest(key))?.version).toBe(3);
  });

  it('refuses an append on an older version and stores nothing', async () => {
    const { store, key, child, routineId } = await setup();
    await store.create(key, doc(routineId, child.id, 'Opstaan'));
    await store.append(key, 1, doc(routineId, child.id, 'Uit bed'));
    expect(await store.append(key, 1, doc(routineId, child.id, 'Wakker'))).toBe('conflict');
    expect(await store.latest(key)).toMatchObject({ version: 2 });
  });

  it("never shows or changes another parent's routine", async () => {
    const { store, key, child, routineId } = await setup();
    await store.create(key, doc(routineId, child.id, 'Opstaan'));
    const stranger = { ...key, accountId: 'parent-b' };
    expect(await store.latest(stranger)).toBeNull();
    expect(await store.append(stranger, 1, doc(routineId, child.id, 'x'))).toBe('not-found');
    expect((await store.latest(key))?.version).toBe(1);
  });

  it('reads a routine only under its own child', async () => {
    const { store, key, child, children, routineId } = await setup();
    await store.create(key, doc(routineId, child.id, 'Opstaan'));
    const sibling = await children.create('parent-a', { nickname: 'Noor', ageBand: null });
    expect(await store.latest({ ...key, childId: sibling.id })).toBeNull();
  });

  it("refuses a routine for another parent's child", async () => {
    const { store, other, routineId } = await setup();
    await expect(
      store.create(
        { accountId: 'parent-a', childId: other.id, routineId },
        doc(routineId, other.id, 'x'),
      ),
    ).rejects.toBeInstanceOf(ChildNotFoundError);
  });

  it('refuses a second version 1 with the same ID', async () => {
    const { store, key, child, routineId } = await setup();
    await store.create(key, doc(routineId, child.id, 'Opstaan'));
    await expect(store.create(key, doc(routineId, child.id, 'x'))).rejects.toBeInstanceOf(
      RoutineExistsError,
    );
  });

  it('deletes the versions with the child', async () => {
    const { store, key, child, children, routineId } = await setup();
    await store.create(key, doc(routineId, child.id, 'Opstaan'));
    await children.remove('parent-a', child.id);
    expect(await store.latest(key)).toBeNull();
  });

  it('lists every version in export-my-data under the child', async () => {
    const { db, database, store, key, child, routineId } = await setup();
    db['auth_user'] = [{ id: 'parent-a', email: 'a@example.org', createdAt: new Date(0) }];
    await store.create(key, doc(routineId, child.id, 'Opstaan'));
    await store.append(key, 1, doc(routineId, child.id, 'Uit bed'));
    const exported = await exportAccountAuthData(database, 'parent-a');
    const routines = exported?.children[0]?.routines;
    expect(routines).toHaveLength(1);
    const withoutIds = (label: string): Record<string, unknown> => {
      const rest: Record<string, unknown> = doc(routineId, child.id, label);
      delete rest['id'];
      delete rest['childId'];
      return rest;
    };
    expect(routines?.[0]?.versions.map((v) => [v.version, v.routine])).toEqual([
      [1, withoutIds('Opstaan')],
      [2, withoutIds('Uit bed')],
    ]);
    expect(typeof routines?.[0]?.versions[0]?.savedAt).toBe('string');
    // No internal IDs in the export, as for the rest of the account data.
    expect(JSON.stringify(exported)).not.toContain(child.id);
    expect(JSON.stringify(exported)).not.toContain(routineId);
  });
});

describe('routineVersionStore: a stored row that is not a document', () => {
  // Validate at the boundary: not "not found" (404), but unreadable (the route answers 500).
  it('rejects with RoutineUnreadableError in memory', async () => {
    const { db, store, key, child, routineId } = await setup();
    await store.create(key, doc(routineId, child.id, 'Opstaan'));
    const row = db[ROUTINE_VERSIONS_TABLE]?.[0];
    if (!row) throw new Error('no row');
    row['document'] = ['not', 'an', 'object'];
    await expect(store.latest(key)).rejects.toBeInstanceOf(RoutineUnreadableError);
  });

  it('rejects with RoutineUnreadableError on PostgreSQL', async () => {
    const client = {
      query: () => Promise.resolve({ rows: [{ version: 1, document: 'text' }], rowCount: 1 }),
      release: () => undefined,
    };
    // Only connect() is used; a fake pool keeps this a unit test.
    const pool = { connect: () => Promise.resolve(client) } as unknown as pg.Pool;
    const store = routineVersionStore({ kind: 'postgres', pool });
    const key = { accountId: 'parent-a', childId: randomUUID(), routineId: randomUUID() };
    await expect(store.latest(key)).rejects.toBeInstanceOf(RoutineUnreadableError);
  });
});
