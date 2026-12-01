import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { exportAccountAuthData } from './account-data.js';
import { memoryAccountsDatabase } from './better-auth.js';
import { ChildNotFoundError, childProfileStore } from './children.js';
import { photoMetadataStore, type NewPhotoRecord } from './photos.js';

const photo = (overrides: Partial<NewPhotoRecord> = {}): NewPhotoRecord => ({
  id: randomUUID(),
  contentType: 'image/jpeg',
  width: 1024,
  height: 1024,
  byteSize: 1234,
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
    store: photoMetadataStore(database),
    a: { accountId: 'parent-a', childId: lukas.id },
    b: { accountId: 'parent-b', childId: other.id },
  };
}

describe('photo metadata store (memory)', () => {
  it('stores a photo for the parent own child and reads it back', async () => {
    const { store, a } = await setup();
    const record = photo({ objectVersion: 'v1' });
    const stored = await store.insert(a, record);
    expect(stored).toMatchObject({ ...record, childId: a.childId });
    expect(stored.createdAt).toBeInstanceOf(Date);
    expect(await store.get(a, record.id)).toEqual(stored);
    expect(await store.byId(record.id)).toEqual(stored);
    expect(await store.count(a)).toBe(1);
  });

  it('refuses another parent child and hides photos from other parents', async () => {
    const { store, a, b } = await setup();
    await expect(store.insert({ ...a, accountId: b.accountId }, photo())).rejects.toBeInstanceOf(
      ChildNotFoundError,
    );
    const record = photo();
    await store.insert(a, record);
    expect(await store.get(b, record.id)).toBeNull();
    expect(await store.get({ ...b, childId: a.childId }, record.id)).toBeNull();
    expect(await store.list(b)).toEqual([]);
    expect(await store.remove(b, record.id)).toBe(false);
    expect(await store.get(a, record.id)).not.toBeNull();
  });

  it('lists newest first and removes one photo', async () => {
    const { store, a } = await setup();
    const first = await store.insert(a, photo());
    await new Promise((resolve) => setTimeout(resolve, 2));
    const second = await store.insert(a, photo());
    expect((await store.list(a)).map((p) => p.id)).toEqual([second.id, first.id]);
    expect(await store.remove(a, first.id)).toBe(true);
    expect((await store.list(a)).map((p) => p.id)).toEqual([second.id]);
    expect(await store.ofAccount(a.accountId)).toHaveLength(1);
  });

  it('lists the photos in export-my-data under their child, without internal child IDs', async () => {
    const { store, a, db } = await setup();
    db['auth_user'] = [{ id: 'parent-a', email: 'a@example.org', createdAt: new Date(0) }];
    const record = photo({ objectVersion: 'v9' });
    const stored = await store.insert(a, record);
    const exported = await exportAccountAuthData({ kind: 'memory', db }, 'parent-a');
    expect(exported?.children[0]?.photos).toEqual([
      {
        photoId: record.id,
        contentType: 'image/jpeg',
        width: 1024,
        height: 1024,
        byteSize: 1234,
        createdAt: stored.createdAt.toISOString(),
      },
    ]);
    expect(exported?.children[1]).toBeUndefined();
    expect(JSON.stringify(exported)).not.toContain(a.childId);
    expect(JSON.stringify(exported)).not.toContain('v9');
  });

  it('drops the photo rows with the child', async () => {
    const { store, children, a } = await setup();
    const record = photo();
    await store.insert(a, record);
    expect(await children.remove(a.accountId, a.childId)).toBe(true);
    expect(await store.byId(record.id)).toBeNull();
  });
});
