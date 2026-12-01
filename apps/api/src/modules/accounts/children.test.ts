import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AGE_BANDS,
  CHILD_CONSENT_WORDING_VERSION,
  CONSENT_LOCALES,
  ChildNotFoundError,
  ConsentRequiredError,
  childProfileStore,
  memoryAccountsDatabase,
  normaliseNickname,
  parseNewChildProfile,
  requireRoutineConsent,
} from './index.js';

describe('normaliseNickname', () => {
  it('trims and normalises to NFC', () => {
    const decomposed = `Zoe${String.fromCodePoint(0x308)}`;
    expect(normaliseNickname(`  ${decomposed}  `)).toBe(`Zo${String.fromCodePoint(0xeb)}`);
  });

  it('accepts any script and 40 characters, counted as code points', () => {
    expect(normaliseNickname('Ζωή')).toBe('Ζωή');
    expect(normaliseNickname('Лука')).toBe('Лука');
    expect(normaliseNickname('😀'.repeat(40))).toBe('😀'.repeat(40));
  });

  it.each([
    ['empty', ''],
    ['only spaces', '   '],
    ['41 characters', 'a'.repeat(41)],
    ['a control character', 'Lu\u0007kas'],
    ['a line break', 'Lu\nkas'],
    ['a line separator', `Lu${String.fromCodePoint(0x2028)}kas`],
    ['a paragraph separator', `Lu${String.fromCodePoint(0x2029)}kas`],
  ])('refuses %s', (_label, raw) => {
    expect(normaliseNickname(raw)).toBeUndefined();
  });

  it.each([
    ['a right-to-left override', 'Lu\u202Ekas'],
    ['a leading left-to-right isolate', '\u2066Lukas'],
    ['only a zero-width space', '\u200B'],
    ['a zero-width non-joiner', 'Lu\u200Ckas'],
    ['a zero-width joiner', 'Lu\u200Dkas'],
    ['a byte order mark inside', 'Lu\uFEFFkas'],
    ['a pop directional isolate', 'Lukas\u2069'],
    ['a left-to-right embedding', '\u202ALukas'],
    ['a right-to-left mark', 'Lu\u200Fkas'],
  ])('refuses %s (format character, \\p{Cf})', (_label, raw) => {
    expect(normaliseNickname(raw)).toBeUndefined();
  });

  it('still accepts Greek, Cyrillic and NFC Zoë', () => {
    expect(normaliseNickname('Ζωή')).toBe('Ζωή');
    expect(normaliseNickname('Лукас')).toBe('Лукас');
    expect(normaliseNickname('Zoë')).toBe('Zoë');
  });
});

describe('parseNewChildProfile', () => {
  it('takes a nickname and an optional age band', () => {
    expect(parseNewChildProfile({ nickname: ' Lukas ' })).toEqual({
      nickname: 'Lukas',
      ageBand: null,
    });
    expect(parseNewChildProfile({ nickname: 'Lukas', ageBand: '6-8' })).toEqual({
      nickname: 'Lukas',
      ageBand: '6-8',
    });
    expect(parseNewChildProfile({ nickname: 'Lukas', ageBand: null })).toEqual({
      nickname: 'Lukas',
      ageBand: null,
    });
  });

  it.each([
    ['no body', undefined],
    ['an array', ['Lukas']],
    ['no nickname', { ageBand: '6-8' }],
    ['a number nickname', { nickname: 7 }],
    ['an unknown age band', { nickname: 'Lukas', ageBand: '7' }],
    ['any other field (DM-04)', { nickname: 'Lukas', birthDate: '2019-01-01' }],
    ['a diagnosis field (DM-04)', { nickname: 'Lukas', diagnosis: 'x' }],
  ])('refuses %s', (_label, body) => {
    expect(parseNewChildProfile(body)).toBeUndefined();
  });

  it('knows the age bands', () => {
    expect(AGE_BANDS).toEqual(['0-2', '3-5', '6-8', '9-11', '12-14', '15-17', '18-plus']);
  });
});

describe('memory store', () => {
  const setup = () => {
    const db = memoryAccountsDatabase();
    return { db, store: childProfileStore({ kind: 'memory', db }) };
  };

  it('keeps children per parent', async () => {
    const { store } = setup();
    const lukas = await store.create('a', { nickname: 'Lukas', ageBand: '6-8' });
    await store.create('b', { nickname: 'Other', ageBand: null });
    expect(lukas).toMatchObject({ nickname: 'Lukas', ageBand: '6-8', consentGiven: false });
    expect((await store.list('a')).map((c) => c.nickname)).toEqual(['Lukas']);
    expect(await store.get('b', lukas.id)).toBeNull();
    expect(await store.remove('b', lukas.id)).toBe(false);
  });

  it('records consent once per wording version and only for the own child', async () => {
    const { db, store } = setup();
    const child = await store.create('a', { nickname: 'Lukas', ageBand: null });
    expect(
      await store.recordConsent('b', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl'),
    ).toBeNull();
    const first = await store.recordConsent('a', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    const again = await store.recordConsent('a', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    expect(again).toEqual(first);
    expect(db['child_consents']).toHaveLength(1);
    expect((await store.get('a', child.id))?.consentGiven).toBe(true);
  });

  it('removing a child removes its consents', async () => {
    const { db, store } = setup();
    const child = await store.create('a', { nickname: 'Lukas', ageBand: null });
    await store.recordConsent('a', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    expect(await store.remove('a', child.id)).toBe(true);
    expect(db['child_profiles']).toEqual([]);
    expect(db['child_consents']).toEqual([]);
  });
});

describe('consent wording version', () => {
  it('is the version of the wording the web app shows (packages/i18n)', () => {
    // The API cannot import the i18n source package (NodeNext resolution, S05-11), so it
    // keeps its own copy; this test reads the i18n constant and keeps the two equal.
    const source = readFileSync(
      new URL('../../../../../packages/i18n/src/consent.ts', import.meta.url),
      'utf8',
    );
    const web = /CHILD_CONSENT_WORDING_VERSION = '([^']+)'/.exec(source)?.[1];
    expect(web).toBeDefined();
    expect(CHILD_CONSENT_WORDING_VERSION).toBe(web);
  });

  it('accepts the same consent languages as packages/i18n', () => {
    const source = readFileSync(
      new URL('../../../../../packages/i18n/src/consent.ts', import.meta.url),
      'utf8',
    );
    const list = /CHILD_CONSENT_LOCALES = \[([^\]]*)\]/.exec(source)?.[1];
    const web = [...(list ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(web).toEqual(['nl', 'en']);
    expect([...CONSENT_LOCALES]).toEqual(web);
  });
});

describe('requireRoutineConsent (PRV-02)', () => {
  const store = childProfileStore({ kind: 'memory', db: memoryAccountsDatabase() });

  it('refuses a child without consent with ConsentRequiredError (403)', async () => {
    const child = await store.create('a', { nickname: 'Lukas', ageBand: null });
    const error = await requireRoutineConsent(store, 'a', child.id).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConsentRequiredError);
    expect(error).toMatchObject({ statusCode: 403, code: 'consent-required' });
  });

  it("refuses another parent's or an unknown child with ChildNotFoundError (404)", async () => {
    const child = await store.create('a', { nickname: 'Lukas', ageBand: null });
    await expect(requireRoutineConsent(store, 'b', child.id)).rejects.toBeInstanceOf(
      ChildNotFoundError,
    );
    await expect(requireRoutineConsent(store, 'a', 'nope')).rejects.toMatchObject({
      statusCode: 404,
      code: 'child-not-found',
    });
  });

  it('returns the child once consent to the current wording is given', async () => {
    const child = await store.create('a', { nickname: 'Lukas', ageBand: null });
    await store.recordConsent('a', child.id, CHILD_CONSENT_WORDING_VERSION, 'nl');
    await expect(requireRoutineConsent(store, 'a', child.id)).resolves.toMatchObject({
      id: child.id,
      consentGiven: true,
    });
  });
});
