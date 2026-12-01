import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  OPT_INS,
  OPT_IN_TABLE,
  OPT_IN_WORDING_VERSIONS,
  exportAccountAuthData,
  memoryAccountsDatabase,
  modelImprovementOptInReader,
  nonEuOptInReader,
  optInStore,
  parseOptInChange,
  type OptIn,
  type OptInChange,
  type OptInStates,
  type OptInStore,
} from './index.js';

const NON_EU = OPT_IN_WORDING_VERSIONS['non-eu-providers'];
const IMPROVE = OPT_IN_WORDING_VERSIONS['model-improvement'];

function setup() {
  const db = memoryAccountsDatabase();
  return { db, store: optInStore({ kind: 'memory', db }) };
}

/** The revision a client would have seen on its last read. */
const revisionOf = async (store: OptInStore, account: string, optIn: OptIn = 'non-eu-providers') =>
  (await store.current(account))[optIn].revision;

/** A change sent with the revision just read, as from a single, up-to-date tab. */
const change = async (
  store: OptInStore,
  account: string,
  c: Omit<OptInChange, 'revision'>,
): Promise<OptInStates> =>
  (await store.record(account, { ...c, revision: await revisionOf(store, account, c.optIn) }))
    .states;

const grantNonEu = (store: OptInStore, account = 'a', locale: 'nl' | 'en' = 'nl') =>
  change(store, account, {
    optIn: 'non-eu-providers',
    granted: true,
    wordingVersion: NON_EU,
    locale,
  });
const revokeNonEu = (store: OptInStore, account = 'a', wordingVersion: string = NON_EU) =>
  change(store, account, {
    optIn: 'non-eu-providers',
    granted: false,
    wordingVersion,
    locale: 'nl',
  });

describe('opt-in ids and wording versions (S-21)', () => {
  it('are the two separate opt-ins with these wording versions', () => {
    expect(OPT_INS).toEqual(['non-eu-providers', 'model-improvement']);
    expect(OPT_IN_WORDING_VERSIONS).toEqual({
      'non-eu-providers': 'non-eu-providers-draft-1',
      'model-improvement': 'model-improvement-draft-1',
    });
  });

  // The compiled API cannot import the packages/i18n source (S05-11), so this reads it.
  it('match the versions packages/i18n shows the wording under', () => {
    const source = readFileSync(
      new URL('../../../../../packages/i18n/src/opt-ins.ts', import.meta.url),
      'utf8',
    );
    for (const optIn of OPT_INS) {
      expect(source).toContain(`'${optIn}': '${OPT_IN_WORDING_VERSIONS[optIn]}'`);
    }
  });
});

describe('opt-in store (memory)', () => {
  it('starts with both opt-ins off', async () => {
    const { store } = setup();
    expect(await store.current('a')).toEqual({
      'non-eu-providers': {
        granted: false,
        outdatedGrant: false,
        wordingVersion: null,
        changedAt: null,
        revision: 0,
      },
      'model-improvement': {
        granted: false,
        outdatedGrant: false,
        wordingVersion: null,
        changedAt: null,
        revision: 0,
      },
    });
  });

  it('grants and revokes one opt-in without touching the other', async () => {
    const { store } = setup();
    const granted = await grantNonEu(store);
    expect(granted['non-eu-providers']).toEqual({
      granted: true,
      outdatedGrant: false,
      wordingVersion: NON_EU,
      changedAt: expect.any(Date),
      revision: 1,
    });
    expect(granted['model-improvement'].granted).toBe(false);

    const revoked = await revokeNonEu(store);
    expect(revoked['non-eu-providers']).toMatchObject({ granted: false, wordingVersion: NON_EU });
  });

  it('keeps every change as its own row, with time, wording version and locale', async () => {
    const { db, store } = setup();
    await grantNonEu(store, 'a', 'en');
    await revokeNonEu(store);
    await change(store, 'a', {
      optIn: 'model-improvement',
      granted: true,
      wordingVersion: IMPROVE,
      locale: 'nl',
    });
    expect(db[OPT_IN_TABLE]).toEqual([
      expect.objectContaining({
        account_id: 'a',
        workspace_id: null,
        opt_in: 'non-eu-providers',
        granted: true,
        wording_version: NON_EU,
        locale: 'en',
        recorded_at: expect.any(Date),
      }),
      expect.objectContaining({ opt_in: 'non-eu-providers', granted: false }),
      expect.objectContaining({ opt_in: 'model-improvement', granted: true }),
    ]);
  });

  it('adds no row when nothing changes, and none for a revoke that was never granted', async () => {
    const { db, store } = setup();
    await revokeNonEu(store);
    await grantNonEu(store);
    await grantNonEu(store);
    expect(db[OPT_IN_TABLE]).toHaveLength(1);
  });

  it('counts a grant only for the current wording version', async () => {
    const { db, store } = setup();
    await grantNonEu(store);
    const row = db[OPT_IN_TABLE]?.[0];
    if (row) row['wording_version'] = 'non-eu-providers-draft-0';
    expect((await store.current('a'))['non-eu-providers']).toMatchObject({
      granted: false,
      outdatedGrant: true,
      wordingVersion: 'non-eu-providers-draft-0',
    });
    await revokeNonEu(store);
    expect((await store.current('a'))['non-eu-providers'].outdatedGrant).toBe(false);
  });

  it('records a revoke against outdated wording', async () => {
    const { db, store } = setup();
    await grantNonEu(store);
    await revokeNonEu(store, 'a', 'non-eu-providers-draft-0');
    expect(db[OPT_IN_TABLE]).toHaveLength(2);
    expect((await store.current('a'))['non-eu-providers'].granted).toBe(false);
  });

  it("a revoke stores the server's current wording version, never the client's", async () => {
    const { db, store } = setup();
    await grantNonEu(store);
    await revokeNonEu(store, 'a', 'something-else-9');
    expect(db[OPT_IN_TABLE]?.[1]).toMatchObject({ granted: false, wording_version: NON_EU });
  });

  it('records a repeated grant in another language as a new row', async () => {
    const { db, store } = setup();
    await grantNonEu(store, 'a', 'nl');
    await grantNonEu(store, 'a', 'en');
    expect(db[OPT_IN_TABLE]?.map((r) => r['locale'])).toEqual(['nl', 'en']);
    await grantNonEu(store, 'a', 'en');
    expect(db[OPT_IN_TABLE]).toHaveLength(2);
  });

  it('gives each state the id of its latest row as revision', async () => {
    const { store } = setup();
    await grantNonEu(store);
    await change(store, 'a', {
      optIn: 'model-improvement',
      granted: true,
      wordingVersion: IMPROVE,
      locale: 'nl',
    });
    const states = await store.current('a');
    expect(states['non-eu-providers'].revision).toBe(1);
    expect(states['model-improvement'].revision).toBe(2);
  });

  it('refuses a change sent with a stale revision and writes nothing', async () => {
    const { db, store } = setup();
    await grantNonEu(store);
    const result = await store.record('a', {
      optIn: 'non-eu-providers',
      granted: false,
      wordingVersion: NON_EU,
      locale: 'nl',
      revision: 0,
    });
    expect(result.status).toBe('conflict');
    expect(result.states['non-eu-providers']).toMatchObject({ granted: true, revision: 1 });
    expect(db[OPT_IN_TABLE]).toHaveLength(1);
  });

  it('never lets a grant from an older view overwrite a later withdrawal', async () => {
    const { store } = setup();
    await grantNonEu(store);
    const seen = await revisionOf(store, 'a');
    // Tab A withdraws; tab B, still showing the first state, then grants in another language.
    const withdrawn = await store.record('a', {
      optIn: 'non-eu-providers',
      granted: false,
      wordingVersion: NON_EU,
      locale: 'nl',
      revision: seen,
    });
    expect(withdrawn.status).toBe('recorded');
    const late = await store.record('a', {
      optIn: 'non-eu-providers',
      granted: true,
      wordingVersion: NON_EU,
      locale: 'en',
      revision: seen,
    });
    expect(late.status).toBe('conflict');
    expect((await store.current('a'))['non-eu-providers'].granted).toBe(false);
  });

  it('checks the revision per opt-in', async () => {
    const { store } = setup();
    await grantNonEu(store);
    const result = await store.record('a', {
      optIn: 'model-improvement',
      granted: true,
      wordingVersion: IMPROVE,
      locale: 'nl',
      revision: 0,
    });
    expect(result.status).toBe('recorded');
  });

  it('keeps accounts apart', async () => {
    const { store } = setup();
    await grantNonEu(store, 'a');
    expect((await store.current('b'))['non-eu-providers'].granted).toBe(false);
  });
});

describe('opt-in store (PostgreSQL client handling)', () => {
  it('destroys the connection when the ROLLBACK after an error fails too', async () => {
    const released: (boolean | undefined)[] = [];
    const client = {
      query: (text: string) =>
        text === 'BEGIN'
          ? Promise.resolve({ rows: [], rowCount: 0 })
          : Promise.reject(new Error('gone')),
      release: (destroy?: boolean) => void released.push(destroy),
    };
    const store = optInStore({
      kind: 'postgres',
      pool: { connect: () => Promise.resolve(client) },
    });
    const grant = {
      optIn: 'non-eu-providers',
      granted: true,
      wordingVersion: NON_EU,
      locale: 'nl',
    };
    await expect(store.record('a', { ...grant, revision: 0 } as OptInChange)).rejects.toThrow(
      'gone',
    );
    expect(released).toEqual([true]);
  });

  it('returns a healthy connection to the pool after a rolled back error', async () => {
    const released: (boolean | undefined)[] = [];
    const client = {
      query: (text: string) =>
        text.includes('pg_advisory_xact_lock')
          ? Promise.reject(new Error('lock'))
          : Promise.resolve({ rows: [], rowCount: 0 }),
      release: (destroy?: boolean) => void released.push(destroy),
    };
    const store = optInStore({
      kind: 'postgres',
      pool: { connect: () => Promise.resolve(client) },
    });
    const grant = {
      optIn: 'non-eu-providers',
      granted: true,
      wordingVersion: NON_EU,
      locale: 'nl',
    };
    await expect(store.record('a', { ...grant, revision: 0 } as OptInChange)).rejects.toThrow(
      'lock',
    );
    expect(released).toEqual([false]);
  });
});

describe('opt-in readers', () => {
  it('nonEuOptInReader reads the store on every call, so a revoke holds at once', async () => {
    const { store } = setup();
    const reader = nonEuOptInReader(store);
    expect(await reader.nonEuAllowed('a')).toBe(false);
    await grantNonEu(store);
    expect(await reader.nonEuAllowed('a')).toBe(true);
    await revokeNonEu(store);
    expect(await reader.nonEuAllowed('a')).toBe(false);
  });

  it('the model improvement reader is separate from the non-EU opt-in', async () => {
    const { store } = setup();
    const reader = modelImprovementOptInReader(store);
    await grantNonEu(store);
    expect(await reader.modelImprovementAllowed('a')).toBe(false);
    await change(store, 'a', {
      optIn: 'model-improvement',
      granted: true,
      wordingVersion: IMPROVE,
      locale: 'en',
    });
    expect(await reader.modelImprovementAllowed('a')).toBe(true);
  });
});

describe('parseOptInChange (HTTP body)', () => {
  const body = { granted: true, wordingVersion: NON_EU, locale: 'en', revision: 3 };

  it('accepts granted, wordingVersion, locale and the revision the client saw', () => {
    expect(parseOptInChange('non-eu-providers', body)).toEqual({
      optIn: 'non-eu-providers',
      granted: true,
      wordingVersion: NON_EU,
      locale: 'en',
      revision: 3,
    });
    expect(parseOptInChange('non-eu-providers', { ...body, revision: 0 })?.revision).toBe(0);
  });

  it.each([
    ['an unknown opt-in', 'marketing', body],
    ['an extra field', 'non-eu-providers', { ...body, x: 1 }],
    ['a missing field', 'non-eu-providers', { granted: true, wordingVersion: NON_EU, revision: 3 }],
    ['no revision', 'non-eu-providers', { granted: true, wordingVersion: NON_EU, locale: 'nl' }],
    ['a string revision', 'non-eu-providers', { ...body, revision: '3' }],
    ['a negative revision', 'non-eu-providers', { ...body, revision: -1 }],
    ['a fractional revision', 'non-eu-providers', { ...body, revision: 1.5 }],
    ['an unsafe integer revision', 'non-eu-providers', { ...body, revision: 2 ** 53 }],
    ['a string granted', 'non-eu-providers', { ...body, granted: 'yes' }],
    ['an unknown locale', 'non-eu-providers', { ...body, locale: 'fr' }],
    ['an empty version', 'non-eu-providers', { ...body, granted: false, wordingVersion: '' }],
    [
      'a 65-character version',
      'non-eu-providers',
      { ...body, granted: false, wordingVersion: 'v'.repeat(65) },
    ],
    [
      'a version with a line break',
      'non-eu-providers',
      { ...body, granted: false, wordingVersion: 'v\n1' },
    ],
    ['no object', 'non-eu-providers', null],
  ])('refuses %s', (_label, optIn, raw) => {
    expect(parseOptInChange(optIn, raw)).toBeUndefined();
  });
});

describe('export (memory)', () => {
  it('lists every opt-in record without internal IDs', async () => {
    const { db, store } = setup();
    db['auth_user'] = [
      {
        id: 'a',
        email: 'ouder@example.org',
        emailVerified: true,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      },
    ];
    await grantNonEu(store, 'a', 'en');
    await revokeNonEu(store);
    await grantNonEu(store, 'b');
    const data = await exportAccountAuthData({ kind: 'memory', db }, 'a');
    expect(data?.optIns).toEqual([
      {
        optIn: 'non-eu-providers',
        granted: true,
        wordingVersion: NON_EU,
        locale: 'en',
        recordedAt: expect.any(String),
      },
      {
        optIn: 'non-eu-providers',
        granted: false,
        wordingVersion: NON_EU,
        locale: 'nl',
        recordedAt: expect.any(String),
      },
    ]);
  });
});
