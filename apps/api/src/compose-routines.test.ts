// server.ts composition of the routines module (S22-2, S24-2, S25-1, S29-6, S30-6, S26-6): with
// login, the database and the private bucket it registers the routines with stored PDFs,
// versions, photos, preview, export and patches; without them every routines route keeps
// answering 503 routines-unavailable. Memory stores and fakes only, no model or bucket.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { composeRoutines, type RoutinesPipeline } from './compose-routines.js';
import {
  CHILD_CONSENT_WORDING_VERSION,
  DevMailbox,
  createAccounts,
  createFakeAuthService,
  memoryAccountsDatabase,
  memoryPhotoFiles,
  type Accounts,
  type AuthUser,
} from './modules/accounts/index.js';

const PUBLIC_URL = 'http://localhost:5173';
const TEST_ONLY_AUTH_SECRET = 'test-only-auth-secret-not-for-any-real-deployment';
const parent: AuthUser = {
  id: 'parent-a',
  email: 'parent-a@example.org',
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
};

const unused = () => Promise.reject(new Error('not used in this test'));

function fakePipeline(): RoutinesPipeline {
  return {
    drafts: { create: unused },
    patches: { propose: unused, resolve: unused },
    symbolViews: { describe: async () => [] },
    memory: { remember: unused, check: unused },
    preview: { preview: unused },
    exporter: { render: unused },
  };
}

/** Real accounts on the memory database; the session is the fake parent's. */
function accountsWith(options: { bucket: boolean }) {
  const db = memoryAccountsDatabase();
  const files = memoryPhotoFiles();
  const real = createAccounts({
    database: { kind: 'memory', db },
    secret: TEST_ONLY_AUTH_SECRET,
    publicUrl: PUBLIC_URL,
    emailSender: new DevMailbox({ log: () => undefined }),
    log: () => undefined,
    ...(options.bucket ? { photoFiles: files } : {}),
  });
  const accounts: Accounts = { ...real, service: createFakeAuthService(parent) };
  return { accounts, files };
}

function compose(accounts: Accounts | undefined, pipeline = fakePipeline()) {
  const logs: string[] = [];
  const calls: unknown[] = [];
  const routines = composeRoutines({
    accounts,
    publicUrl: accounts ? PUBLIC_URL : undefined,
    textLocale: (locale) => locale === 'nl-BE',
    symbolUse: { usable: async () => true },
    pipeline: async (photo) => (calls.push(photo), pipeline),
    log: (line) => logs.push(line),
  });
  return { routines, logs, calls };
}

const childPaths = (childId: string, routineId: string) => {
  const base = `/v1/children/${childId}/routines`;
  return [
    ['POST', `${base}/drafts`],
    ['GET', base],
    ['GET', `${base}/${routineId}`],
    ['DELETE', `${base}/${routineId}`],
    ['GET', `${base}/${routineId}/preview?version=1`],
    ['POST', `${base}/${routineId}/exports`],
    ['POST', `${base}/${routineId}/patches`],
    ['POST', `${base}/${routineId}/patches/apply`],
    ['GET', `${base}/${routineId}/versions`],
    ['PUT', `/v1/children/${childId}/symbols/hygiene.brush-teeth`],
  ] as const;
};

describe('composeRoutines (server.ts wiring)', () => {
  it('with login, database and private bucket wires versions, PDFs, photos and the pipeline', async () => {
    const { accounts } = accountsWith({ bucket: true });
    const pipeline = fakePipeline();
    const { routines, calls } = compose(accounts, pipeline);
    const options = await routines;
    expect(options).toBeDefined();
    expect(options!.versions).toBe(accounts.routineVersions);
    expect(options!.pdfs).toBe(accounts.pdfs);
    expect(options!.photos).toBe(accounts.photos);
    expect(options!.preview).toBe(pipeline.preview);
    expect(options!.exporter).toBe(pipeline.exporter);
    expect(options!.patches).toBe(pipeline.patches);
    expect(options!.drafts).toBe(pipeline.drafts);
    expect(options!.memory).toBe(pipeline.memory);
    expect(options!.publicUrl).toBe(PUBLIC_URL);
    // The renderer's photo reader is accounts.photos.renderAsset (S26-6).
    expect(calls).toHaveLength(1);
    const photo = calls[0] as (id: string) => Promise<unknown>;
    await expect(photo('not-a-photo')).rejects.toMatchObject({ name: 'PhotoMissingError' });
  });

  it('registers the routines routes: no route answers routines-unavailable', async () => {
    const { accounts } = accountsWith({ bucket: true });
    const app = buildApp({ accounts, routines: await compose(accounts).routines });
    for (const [method, url] of childPaths(randomUUID(), randomUUID())) {
      const res = await app.inject({ method, url, headers: { origin: PUBLIC_URL }, payload: {} });
      expect(res.json<{ error?: string }>().error, `${method} ${url}`).not.toBe(
        'routines-unavailable',
      );
    }
  });

  it.each([
    ['no login (no accounts)', undefined, /needs login/],
    ['no private bucket', accountsWith({ bucket: false }).accounts, /needs the private bucket/],
  ])('with %s builds nothing and the routes answer 503', async (_, accounts, why) => {
    const { routines, logs, calls } = compose(accounts);
    expect(await routines).toBeUndefined();
    expect(calls).toEqual([]);
    expect(logs).toEqual([expect.stringMatching(why)]);
    const app = buildApp({ ...(accounts ? { accounts } : {}), routines: await routines });
    for (const [method, url] of childPaths(randomUUID(), randomUUID())) {
      const res = await app.inject({ method, url, headers: { origin: PUBLIC_URL }, payload: {} });
      expect(res.statusCode, `${method} ${url}`).toBe(503);
      expect(res.json()).toEqual({ error: 'routines-unavailable' });
    }
  });

  // S-33: account deletion purges the in-process caches that hold the account: the pipeline's
  // harness caches and the edit proposal records the routes keep.
  it('account deletion purges the pipeline caches and the proposal store of the account', async () => {
    const { accounts } = accountsWith({ bucket: true });
    const purged: string[] = [];
    const pipeline = { ...fakePipeline(), purgeAccount: (id: string) => purged.push(id) };
    const options = await compose(accounts, pipeline).routines;
    const proposals = options!.proposals!;
    const record = {
      accountId: parent.id,
      childId: 'c',
      routineId: randomUUID(),
      baseVersion: 1,
      digest: 'd',
    };
    const id = proposals.put({ ...record, provenance: {} as never });
    await accounts.dataRights.deleteAccount(parent);
    expect(purged).toEqual([parent.id]);
    expect(proposals.find(id, record)).toBeUndefined();
  });

  it('builds nothing when the pipeline is not available', async () => {
    const { accounts } = accountsWith({ bucket: true });
    const options = await composeRoutines({
      accounts,
      publicUrl: PUBLIC_URL,
      textLocale: () => true,
      symbolUse: { usable: async () => true },
      pipeline: async () => undefined,
      log: () => undefined,
    });
    expect(options).toBeUndefined();
  });

  // S29-6: the wiring passes accounts.pdfs, so a routine delete removes its stored PDFs.
  it('a routine delete through the wired module removes its stored PDFs, file and record', async () => {
    const { accounts, files } = accountsWith({ bucket: true });
    const app = buildApp({ accounts, routines: await compose(accounts).routines });
    const child = await accounts.children.create(parent.id, { nickname: 'Lukas', ageBand: null });
    await accounts.children.recordConsent(parent.id, child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    const key = { accountId: parent.id, childId: child.id };
    const routineId = randomUUID();
    await accounts.routineVersions.create({ ...key, routineId }, { id: routineId, steps: [] });
    const pdf = new TextEncoder().encode('%PDF-1.7\n%test\n%%EOF\n');
    await accounts.pdfs!.save(key, { routineId, version: 1, pdf, pageCount: 1 });
    expect([...files.objects.keys()].filter((k) => k.startsWith('pdfs/'))).toHaveLength(1);

    const res = await app.inject({
      method: 'DELETE',
      url: `/v1/children/${child.id}/routines/${routineId}`,
      headers: { origin: PUBLIC_URL },
    });
    expect(res.statusCode).toBe(204);
    expect(await accounts.pdfs!.find(key, routineId, 1)).toBeNull();
    expect([...files.objects.keys()].filter((k) => k.startsWith('pdfs/'))).toEqual([]);
    expect(await accounts.routineVersions.latest({ ...key, routineId })).toBeNull();
  });
});
