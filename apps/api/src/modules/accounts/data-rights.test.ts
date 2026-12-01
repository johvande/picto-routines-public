// Export my data and delete account (S-33, PRV-05) on the in-memory store with a memory bucket.
// pg-account-deletion.test.ts runs deletion against PostgreSQL and the S3 dev bucket.
import { validateRoutine } from '@picto/schema';
import { describe, expect, it } from 'vitest';
import { memoryAccountsDatabase } from './better-auth.js';
import { childProfileStore } from './children.js';
import { aiKeyStore } from './ai-keys.js';
import { createDataRights, type DataRightsDeps } from './data-rights.js';
import { createRoutinePdfService } from './pdf-service.js';
import { createPdfUrlSigner } from './pdf-urls.js';
import { memoryPhotoFiles, photoObjectKey } from './photo-files.js';
import { createPhotoService } from './photo-service.js';
import { createPhotoUrlSigner } from './photo-urls.js';
import { photoMetadataStore } from './photos.js';
import { pdfObjectKey } from './pdf-service.js';
import { routinePdfStore } from './routine-pdfs.js';
import { AUTH_TABLES } from './settings.js';
import { SEED_PDF, seedAccountData } from './test-support/account-seed.js';
import { collect, readZip } from './test-support/zip-reader.js';

const SECRET = 'a-test-secret-that-is-long-enough-1234';
const json = (bytes: Uint8Array | undefined): unknown =>
  JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array()));

async function setup(overrides: Partial<DataRightsDeps> = {}) {
  const db = memoryAccountsDatabase();
  const database = { kind: 'memory' as const, db };
  const children = childProfileStore(database);
  const files = memoryPhotoFiles();
  const pdfs = createRoutinePdfService({
    children,
    metadata: routinePdfStore(database),
    files,
    signer: createPdfUrlSigner(SECRET),
    log: () => undefined,
  });
  const photos = createPhotoService({
    children,
    metadata: photoMetadataStore(database),
    files,
    signer: createPhotoUrlSigner(SECRET),
    pdfs,
    log: () => undefined,
  });
  const now = new Date('2026-11-02T10:00:00Z');
  for (const id of ['parent-a', 'parent-b']) {
    db[AUTH_TABLES.user]?.push({
      id,
      email: `${id}@example.org`,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
      lastLoginAt: now,
      locale: 'nl-BE',
    });
    db[AUTH_TABLES.session]?.push({ id: `s-${id}`, userId: id, token: `t-${id}` });
    db[AUTH_TABLES.passkey]?.push({ id: `p-${id}`, userId: id, deviceType: 'singleDevice' });
    db[AUTH_TABLES.account]?.push({ id: `acc-${id}`, userId: id, providerId: 'magic-link' });
    db[AUTH_TABLES.verification]?.push({
      id: `v-${id}`,
      identifier: `link-${id}`,
      value: JSON.stringify({ type: 'magic-link', email: `${id}@example.org` }),
    });
  }
  const a = await seedAccountData(database, 'parent-a', { photos, pdfs });
  const b = await seedAccountData(database, 'parent-b', { photos, pdfs });
  const events: string[] = [];
  const sent: { to: string; locale: string }[] = [];
  const lines: string[] = [];
  const rights = createDataRights({
    database,
    photos,
    pdfs,
    emailSender: {
      sendAccountDeleted: (message) => {
        events.push('email');
        sent.push(message);
        return Promise.resolve();
      },
    },
    log: (line) => lines.push(line),
    ...overrides,
  });
  return { db, files, rights, a, b, events, sent, lines, photos, pdfs };
}

const userA = { id: 'parent-a', email: 'parent-a@example.org', locale: 'nl-BE' };

/** Every memory row that still names the account, by table. */
function rowsOf(db: Record<string, Record<string, unknown>[]>, accountId: string) {
  return Object.entries(db).flatMap(([table, rows]) =>
    rows
      .filter((r) => JSON.stringify(r).includes(accountId))
      .map((r) => `${table}:${String(r['id'] ?? '')}`),
  );
}

describe('export my data (S-33)', () => {
  it('builds one ZIP with the account JSON, every routine version, photos and PDFs', async () => {
    const { rights, a, files } = await setup();
    const archive = await rights.exportArchive('parent-a');
    if (archive === null || archive === 'too-large') throw new Error('no archive');
    const entries = readZip(await collect(archive));
    const names = entries.map((e) => e.name);
    expect(names).toEqual([
      'account.json',
      `routines/${a.routineId}/version-1.json`,
      `routines/${a.routineId}/version-2.json`,
      `photos/${a.photoId}.png`,
      `pdfs/${a.pdfId}.pdf`,
    ]);
    const account = json(entries[0]?.bytes) as {
      email: string;
      children: { nickname: string; routines: unknown[] }[];
    };
    expect(account.email).toBe('parent-a@example.org');
    expect(account.children.map((c) => c.nickname)).toEqual(['Lukas', 'Mira']);
    // The routine files are the documents as stored, so they keep their IDs and validate.
    for (const entry of entries.slice(1, 3)) {
      const doc = json(entry.bytes);
      expect(validateRoutine(doc)).toMatchObject({ ok: true });
      expect(doc).toMatchObject({ id: a.routineId, childId: a.childIds[0] });
    }
    expect((json(entries[2]?.bytes) as { steps: { label: string }[] }).steps[0]?.label).toBe(
      'Wakker',
    );
    expect(entries[3]?.bytes).toEqual(files.objects.get(photoObjectKey(a.photoId))?.bytes);
    expect(entries[4]?.bytes).toEqual(SEED_PDF);
  });

  it('lists the own AI key by provider, model and hint, never the key (ADR-0089)', async () => {
    const db = memoryAccountsDatabase();
    const store = aiKeyStore({ kind: 'memory', db }, 'test-secret-not-real-0123456789abcdef');
    const key = 'sk-ant-api03-not-a-real-key-0123456789abcdefWXYZ';
    await store.save('parent-a', { provider: 'anthropic', model: 'claude-opus-5-5', key });
    const { rights } = await setup({ aiKeys: store });
    const archive = await rights.exportArchive('parent-a');
    if (archive === null || archive === 'too-large') throw new Error('no archive');
    const bytes = await collect(archive);
    const account = json(readZip(bytes)[0]?.bytes) as { ownAiKeys: unknown[] };
    expect(account.ownAiKeys).toEqual([
      expect.objectContaining({ provider: 'anthropic', model: 'claude-opus-5-5', keyHint: 'WXYZ' }),
    ]);
    expect(new TextDecoder().decode(bytes)).not.toContain('sk-ant');
    const other = await rights.exportArchive('parent-b');
    if (other === null || other === 'too-large') throw new Error('no archive');
    expect(json(readZip(await collect(other))[0]?.bytes)).toMatchObject({ ownAiKeys: [] });
  });

  it('holds nothing of another parent', async () => {
    const { rights, b } = await setup();
    const archive = await rights.exportArchive('parent-a');
    if (archive === null || archive === 'too-large') throw new Error('no archive');
    const all = new TextDecoder().decode(await collect(archive));
    for (const id of [b.routineId, b.photoId, b.pdfId, 'parent-b', ...b.childIds]) {
      expect(all).not.toContain(id);
    }
  });

  it('skips a bucket file that is gone and still writes a valid ZIP', async () => {
    const { rights, a, files } = await setup();
    files.objects.delete(pdfObjectKey(a.pdfId));
    const archive = await rights.exportArchive('parent-a');
    if (archive === null || archive === 'too-large') throw new Error('no archive');
    const names = readZip(await collect(archive)).map((e) => e.name);
    expect(names).not.toContain(`pdfs/${a.pdfId}.pdf`);
    expect(names).toContain(`photos/${a.photoId}.png`);
  });

  it('logs a bucket error in the middle of the stream by its name only (S-33 review)', async () => {
    const { rights, lines, files, a } = await setup();
    const get = files.get;
    files.get = (key, version) =>
      key === pdfObjectKey(a.pdfId) ? Promise.reject(new RangeError(a.pdfId)) : get(key, version);
    const archive = await rights.exportArchive('parent-a');
    if (archive === null || archive === 'too-large') throw new Error('no archive');
    await expect(collect(archive)).rejects.toBeInstanceOf(RangeError);
    expect(lines).toEqual(['accounts: export stream failed (RangeError)']);
  });

  it('answers null for an unknown account and too-large over the size limit', async () => {
    const { rights } = await setup();
    expect(await rights.exportArchive('no-such-user')).toBeNull();
    const small = await setup({ maxBytes: 1024 });
    expect(await small.rights.exportArchive('parent-a')).toBe('too-large');
  });
});

describe('delete account (S-33)', () => {
  it('purges rows, bucket files and caches, then sends the confirmation email', async () => {
    const { db, files, rights, a, b, events, sent } = await setup();
    rights.onAccountDeleted((id) => events.push(`purge:${id}`));
    expect(await rights.deleteAccount(userA)).toEqual({ confirmationSent: true });
    expect(rowsOf(db, 'parent-a')).toEqual([]);
    expect(files.objects.has(photoObjectKey(a.photoId))).toBe(false);
    expect(files.objects.has(pdfObjectKey(a.pdfId))).toBe(false);
    // Caches are purged after the data, and the email goes last.
    expect(events).toEqual(['purge:parent-a', 'email']);
    // The message names the address and the language, nothing else.
    expect(sent).toEqual([{ to: 'parent-a@example.org', locale: 'nl-BE' }]);
    // The other parent keeps everything.
    expect(files.objects.has(photoObjectKey(b.photoId))).toBe(true);
    expect(files.objects.has(pdfObjectKey(b.pdfId))).toBe(true);
    expect(rowsOf(db, 'parent-b').length).toBeGreaterThan(10);
  });

  it('keeps every row and sends nothing when a bucket delete fails', async () => {
    const { db, rights, events, pdfs } = await setup({
      pdfs: undefined,
      photos: undefined,
    });
    const before = rowsOf(db, 'parent-a');
    const broken = createDataRights({
      database: { kind: 'memory', db },
      photos: {
        deleteAccountFiles: () => Promise.reject(new Error('bucket down')),
        deleteFiles: () => Promise.resolve(),
      },
      pdfs,
      emailSender: { sendAccountDeleted: () => Promise.resolve(void events.push('email')) },
      log: () => undefined,
    });
    rights.onAccountDeleted(() => events.push('purge'));
    await expect(broken.deleteAccount(userA)).rejects.toThrow('bucket down');
    expect(rowsOf(db, 'parent-a')).toEqual(before);
    expect(events).toEqual([]);
  });

  it('reports a failed email without the address in the log', async () => {
    const { db, rights, lines } = await setup({
      emailSender: { sendAccountDeleted: () => Promise.reject(new Error('smtp parent-a')) },
    });
    expect(await rights.deleteAccount(userA)).toEqual({ confirmationSent: false });
    expect(rowsOf(db, 'parent-a')).toEqual([]);
    expect(lines).toEqual(['accounts: account deletion confirmation email failed (Error)']);
  });

  it('sends no second email when the account was already deleted (S-33 review)', async () => {
    const { rights, sent } = await setup();
    await rights.deleteAccount(userA);
    expect(await rights.deleteAccount(userA)).toEqual({ confirmationSent: false });
    expect(sent).toHaveLength(1);
  });

  it('logs files it could not delete after the rows are gone, and still purges caches and sends the email (S33-8)', async () => {
    // PostgreSQL path: one photo record stored after the first file pass, its file delete fails.
    const client = {
      query: (text: string) =>
        Promise.resolve(
          /^SELECT id, object_version FROM child_photos/.test(text.trim())
            ? { rows: [{ id: 'p1', object_version: null }], rowCount: 1 }
            : { rows: [], rowCount: 1 },
        ),
      release: () => undefined,
    };
    const events: string[] = [];
    const lines: string[] = [];
    const files = {
      deleteAccountFiles: () => Promise.resolve(),
      deleteFiles: () => Promise.resolve(),
    };
    const rights = createDataRights({
      database: { kind: 'postgres', pool: { connect: () => Promise.resolve(client) } },
      photos: { ...files, deleteFiles: () => Promise.reject(new RangeError('photos/p1')) },
      pdfs: files,
      emailSender: { sendAccountDeleted: () => Promise.resolve(void events.push('email')) },
      log: (line) => lines.push(line),
    });
    rights.onAccountDeleted(() => events.push('purge'));
    expect(await rights.deleteAccount(userA)).toEqual({ confirmationSent: true });
    expect(events).toEqual(['purge', 'email']);
    // The error class only: no key, no address.
    expect(lines).toEqual(['accounts: bucket files left after account deletion (RangeError)']);
  });

  it('still sends the email when a cache purge throws', async () => {
    const { rights, sent, lines } = await setup();
    rights.onAccountDeleted(() => {
      throw new Error('cache');
    });
    expect(await rights.deleteAccount(userA)).toEqual({ confirmationSent: true });
    expect(sent).toHaveLength(1);
    expect(lines).toEqual(['accounts: cache purge after account deletion failed (Error)']);
  });
});
