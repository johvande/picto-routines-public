import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { exportAccountAuthData } from './account-data.js';
import { memoryAccountsDatabase } from './better-auth.js';
import { ChildNotFoundError, childProfileStore } from './children.js';
import { routinePdfStore, type NewRoutinePdf } from './routine-pdfs.js';
import { routineVersionStore } from './routine-versions.js';

// Stored PDF records (S-25): which child and routine version a PDF in the private bucket is
// of. No title, label or file name is stored.

const ROUTINE = randomUUID();
const pdf = (overrides: Partial<NewRoutinePdf> = {}): NewRoutinePdf => ({
  id: randomUUID(),
  routineId: ROUTINE,
  routineVersion: 1,
  pageCount: 2,
  byteSize: 4096,
  objectVersion: null,
  ...overrides,
});

async function setup() {
  const db = memoryAccountsDatabase();
  const database = { kind: 'memory' as const, db };
  const children = childProfileStore(database);
  const lukas = await children.create('parent-a', { nickname: 'Lukas', ageBand: null });
  const other = await children.create('parent-b', { nickname: 'Mira', ageBand: null });
  return {
    db,
    children,
    store: routinePdfStore(database),
    a: { accountId: 'parent-a', childId: lukas.id },
    b: { accountId: 'parent-b', childId: other.id },
  };
}

describe('routine PDF store (memory)', () => {
  it('stores a PDF for the parent own child and finds it by routine version', async () => {
    const { store, a } = await setup();
    const record = pdf({ objectVersion: 'v1' });
    const stored = await store.insert(a, record);
    expect(stored).toMatchObject({ ...record, childId: a.childId, accountId: a.accountId });
    expect(stored.createdAt).toBeInstanceOf(Date);
    expect(await store.find(a, ROUTINE, 1)).toEqual(stored);
    expect(await store.find(a, ROUTINE, 2)).toBeNull();
    expect(await store.get(a, record.id)).toEqual(stored);
    expect(await store.byId(record.id)).toEqual(stored);
  });

  it('refuses another parent child and hides PDFs from other parents', async () => {
    const { store, a, b } = await setup();
    await expect(store.insert({ ...a, accountId: b.accountId }, pdf())).rejects.toBeInstanceOf(
      ChildNotFoundError,
    );
    const record = pdf();
    await store.insert(a, record);
    expect(await store.get(b, record.id)).toBeNull();
    expect(await store.find({ ...b, childId: a.childId }, ROUTINE, 1)).toBeNull();
    expect(await store.list(b)).toEqual([]);
    expect(await store.remove(b, record.id)).toBe(false);
    expect(await store.get(a, record.id)).not.toBeNull();
  });

  it('keeps one PDF per routine version', async () => {
    const { store, a } = await setup();
    const first = await store.insert(a, pdf());
    const again = await store.insert(a, pdf());
    expect(again).toEqual(first);
    expect(await store.list(a)).toHaveLength(1);
  });

  it('lists newest first, removes one, and lists the account oldest first', async () => {
    const { store, a } = await setup();
    const one = await store.insert(a, pdf({ routineVersion: 1 }));
    await new Promise((resolve) => setTimeout(resolve, 2));
    const two = await store.insert(a, pdf({ routineVersion: 2 }));
    expect((await store.list(a)).map((r) => r.id)).toEqual([two.id, one.id]);
    expect((await store.ofAccount(a.accountId)).map((r) => r.id)).toEqual([one.id, two.id]);
    expect(await store.remove(a, one.id)).toBe(true);
    expect((await store.list(a)).map((r) => r.id)).toEqual([two.id]);
  });

  it('goes with the child', async () => {
    const { store, children, a } = await setup();
    await store.insert(a, pdf());
    await children.remove(a.accountId, a.childId);
    expect(await store.ofAccount(a.accountId)).toEqual([]);
  });

  it('is in export-my-data under the child, without internal IDs of the account', async () => {
    const { db, store, a } = await setup();
    db['auth_user'] = [{ id: 'parent-a', email: 'a@example.org', createdAt: new Date(0) }];
    const record = await store.insert(a, pdf({ pageCount: 3, byteSize: 777 }));
    const data = await exportAccountAuthData({ kind: 'memory', db }, a.accountId);
    expect(data?.children[0]?.pdfs).toEqual([
      {
        pdfId: record.id,
        routineVersion: 1,
        pageCount: 3,
        byteSize: 777,
        createdAt: record.createdAt.toISOString(),
      },
    ]);
    expect(JSON.stringify(data)).not.toContain(a.childId);
    // Routine IDs are not in the export (S-23), so the PDF entry names none either.
    expect(JSON.stringify(data)).not.toContain(ROUTINE);
  });

  it('names its PDF on the exported routine version it prints', async () => {
    const { db, store, a } = await setup();
    db['auth_user'] = [{ id: 'parent-a', email: 'a@example.org', createdAt: new Date(0) }];
    const versions = routineVersionStore({ kind: 'memory', db });
    const other = randomUUID();
    await versions.create({ ...a, routineId: ROUTINE }, { title: 'Ochtend' });
    await versions.append({ ...a, routineId: ROUTINE }, 1, { title: 'Ochtend 2' });
    await versions.create({ ...a, routineId: other }, { title: 'Avond' });
    const two = await store.insert(a, pdf({ routineVersion: 2 }));
    const avond = await store.insert(a, pdf({ routineId: other }));
    const data = await exportAccountAuthData({ kind: 'memory', db }, a.accountId);
    const routines = data?.children[0]?.routines ?? [];
    const byTitle = (title: string) =>
      routines.flatMap((r) => r.versions).find((v) => v.routine['title'] === title);
    expect(byTitle('Ochtend')?.pdfId).toBeUndefined();
    expect(byTitle('Ochtend 2')?.pdfId).toBe(two.id);
    expect(byTitle('Avond')?.pdfId).toBe(avond.id);
    expect(JSON.stringify(data)).not.toContain(ROUTINE);
  });
});
