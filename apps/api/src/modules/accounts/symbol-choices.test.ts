// Symbol choices (S-10, PIC-06) on the in-memory accounts store: one row per child and
// concept, plus account defaults per concept (ADR-0026, ADR-0029: keyed on concept ID, the
// set ID is stored with the symbol so memory carries over a set swap); only for the parent's
// own children; deleted with the child and in the export. The PostgreSQL store has the same
// tests in pg-symbol-choices.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ChildNotFoundError,
  InvalidSymbolChoiceError,
  childProfileStore,
  exportAccountAuthData,
  memoryAccountsDatabase,
  symbolChoiceStore,
  type MemoryAccountsDatabase,
} from './index.js';
import { AUTH_TABLES } from './settings.js';

const CONCEPT = 'hygiene.brush-teeth';
const SET = 'own-set';
const OTHER_SET = 'other-set';

function setup() {
  const db: MemoryAccountsDatabase = memoryAccountsDatabase();
  const database = { kind: 'memory' as const, db };
  const addUser = (id: string) =>
    (db[AUTH_TABLES.user] ??= []).push({
      id,
      email: `${id}@example.org`,
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  addUser('a');
  addUser('b');
  return {
    db,
    database,
    children: childProfileStore(database),
    choices: symbolChoiceStore(database),
  };
}

describe('SymbolChoiceStore port', () => {
  // The compiled API cannot import the packages/retrieval source (S05-11), so this reads it
  // and compares the repeated declarations, without comments and with ConceptId as string.
  const declaration = (source: string, name: string) => {
    // An interface ends at the first closing brace at the start of a line; a type at `;`.
    const match =
      new RegExp(`export interface ${name} \\{\\n[^]*?\\n\\}\\n`).exec(source) ??
      new RegExp(`export type ${name} = [^;]*;`).exec(source);
    if (!match) throw new Error(`${name} not found`);
    return match[0]
      .replace(/\/\*[^]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
      .replace(/\bConceptId\b/g, 'string')
      .replace(/\s+/g, ' ')
      .trim();
  };
  const retrieval = readFileSync(
    new URL('../../../../../packages/retrieval/src/memory.ts', import.meta.url),
    'utf8',
  );
  const api = readFileSync(new URL('./symbol-choices.ts', import.meta.url), 'utf8');

  it.each([
    ['SymbolChoiceKey'],
    ['AccountDefaultKey'],
    ['StoredSymbolChoice'],
    ['SymbolChoiceStore'],
  ])('%s matches packages/retrieval', (name) => {
    expect(declaration(api, name)).toBe(declaration(retrieval, name));
  });

  it('the store has exactly the port methods', () => {
    const { choices } = setup();
    const port = declaration(api, 'SymbolChoiceStore');
    const methods = [
      'findChoices',
      'saveAccountDefault',
      'saveChildChoice',
      'saveChildChoiceAndAccountDefault',
    ];
    for (const method of methods) expect(port).toContain(`${method}(`);
    expect(Object.keys(choices).sort()).toEqual(methods);
  });
});

describe('symbol choice store (memory)', () => {
  it('stores and replaces a child choice and an account default', async () => {
    const { children, choices } = setup();
    const lukas = await children.create('a', { nickname: 'Lukas', ageBand: null });
    const key = { accountId: 'a', childId: lukas.id, conceptId: CONCEPT };
    expect(await choices.findChoices(key)).toEqual({});
    await choices.saveChildChoice({ ...key, setId: SET, symbolId: 's1' });
    await choices.saveChildChoice({ ...key, setId: SET, symbolId: 's2' });
    await choices.saveAccountDefault({
      accountId: 'a',
      conceptId: CONCEPT,
      setId: SET,
      symbolId: 's3',
    });
    expect(await choices.findChoices(key)).toEqual({
      child: { setId: SET, symbolId: 's2' },
      account: { setId: SET, symbolId: 's3' },
    });
    expect(await choices.findChoices({ ...key, conceptId: 'meal.breakfast' })).toEqual({});
  });

  it('a choice in another set replaces the row for that concept (one row per concept)', async () => {
    const { db, children, choices } = setup();
    const lukas = await children.create('a', { nickname: 'Lukas', ageBand: null });
    const key = { accountId: 'a', childId: lukas.id, conceptId: CONCEPT };
    await choices.saveChildChoice({ ...key, setId: SET, symbolId: 's1' });
    await choices.saveAccountDefault({
      accountId: 'a',
      conceptId: CONCEPT,
      setId: SET,
      symbolId: 's3',
    });
    await choices.saveChildChoice({ ...key, setId: OTHER_SET, symbolId: 'b1' });
    await choices.saveAccountDefault({
      accountId: 'a',
      conceptId: CONCEPT,
      setId: OTHER_SET,
      symbolId: 'b3',
    });
    expect(await choices.findChoices(key)).toEqual({
      child: { setId: OTHER_SET, symbolId: 'b1' },
      account: { setId: OTHER_SET, symbolId: 'b3' },
    });
    expect(db['child_symbol_choices']).toHaveLength(1);
    expect(db['account_symbol_defaults']).toHaveLength(1);
  });

  it('saveChildChoiceAndAccountDefault writes the child choice and the account default', async () => {
    const { children, choices } = setup();
    const lukas = await children.create('a', { nickname: 'Lukas', ageBand: null });
    const anna = await children.create('a', { nickname: 'Anna', ageBand: null });
    const key = { accountId: 'a', childId: lukas.id, conceptId: CONCEPT };
    await choices.saveChildChoiceAndAccountDefault({ ...key, setId: SET, symbolId: 's1' });
    expect(await choices.findChoices(key)).toEqual({
      child: { setId: SET, symbolId: 's1' },
      account: { setId: SET, symbolId: 's1' },
    });
    expect(await choices.findChoices({ ...key, childId: anna.id })).toEqual({
      account: { setId: SET, symbolId: 's1' },
    });
  });

  it("saveChildChoiceAndAccountDefault writes neither row for another parent's child", async () => {
    const { db, children, choices } = setup();
    const lukas = await children.create('a', { nickname: 'Lukas', ageBand: null });
    await expect(
      choices.saveChildChoiceAndAccountDefault({
        accountId: 'b',
        childId: lukas.id,
        conceptId: CONCEPT,
        setId: SET,
        symbolId: 's1',
      }),
    ).rejects.toBeInstanceOf(ChildNotFoundError);
    expect(db['child_symbol_choices'] ?? []).toEqual([]);
    expect(db['account_symbol_defaults'] ?? []).toEqual([]);
  });

  it("never reads or writes another parent's child", async () => {
    const { children, choices } = setup();
    const lukas = await children.create('a', { nickname: 'Lukas', ageBand: null });
    const mine = { accountId: 'a', childId: lukas.id, conceptId: CONCEPT };
    await choices.saveChildChoice({ ...mine, setId: SET, symbolId: 's1' });
    await choices.saveAccountDefault({
      accountId: 'a',
      conceptId: CONCEPT,
      setId: SET,
      symbolId: 's9',
    });
    const theirs = { ...mine, accountId: 'b' };
    expect(await choices.findChoices(theirs)).toEqual({});
    await expect(
      choices.saveChildChoice({ ...theirs, setId: SET, symbolId: 's2' }),
    ).rejects.toBeInstanceOf(ChildNotFoundError);
    expect(await choices.findChoices(mine)).toEqual({
      child: { setId: SET, symbolId: 's1' },
      account: { setId: SET, symbolId: 's9' },
    });
  });

  it.each([
    ['a child ID that is not a UUID', { childId: 'not-a-uuid' }],
    ['an unknown child', { childId: '00000000-0000-4000-8000-000000000009' }],
  ])('refuses %s as not found', async (_label, over) => {
    const { choices } = setup();
    const key = { accountId: 'a', conceptId: CONCEPT, ...over };
    expect(await choices.findChoices(key)).toEqual({});
    await expect(
      choices.saveChildChoice({ ...key, setId: SET, symbolId: 's1' }),
    ).rejects.toBeInstanceOf(ChildNotFoundError);
    await expect(
      choices.saveChildChoiceAndAccountDefault({ ...key, setId: SET, symbolId: 's1' }),
    ).rejects.toBeInstanceOf(ChildNotFoundError);
  });

  it.each([
    ['free text as concept ID', { conceptId: 'Tanden poetsen' }],
    ['a concept ID without a dot', { conceptId: 'brush-teeth' }],
    ['an upper-case set ID', { setId: 'Own' }],
    ['an empty symbol ID', { symbolId: '' }],
    ['a symbol ID longer than 200 characters', { symbolId: 's'.repeat(201) }],
    ['a symbol ID with a control character', { symbolId: 's\u0000' }],
    ['a symbol ID with a zero-width space', { symbolId: `s${String.fromCodePoint(0x200b)}1` }],
    [
      'a symbol ID with a right-to-left override',
      { symbolId: `s${String.fromCodePoint(0x202e)}1` },
    ],
  ])('refuses %s', async (_label, over) => {
    const { children, choices } = setup();
    const lukas = await children.create('a', { nickname: 'Lukas', ageBand: null });
    const choice = {
      accountId: 'a',
      childId: lukas.id,
      conceptId: CONCEPT,
      setId: SET,
      symbolId: 's1',
      ...over,
    };
    await expect(choices.saveChildChoice(choice)).rejects.toBeInstanceOf(InvalidSymbolChoiceError);
    await expect(choices.saveAccountDefault(choice)).rejects.toBeInstanceOf(
      InvalidSymbolChoiceError,
    );
    await expect(choices.saveChildChoiceAndAccountDefault(choice)).rejects.toBeInstanceOf(
      InvalidSymbolChoiceError,
    );
  });

  it('deleting a child deletes its choices and keeps the account default', async () => {
    const { db, children, choices } = setup();
    const lukas = await children.create('a', { nickname: 'Lukas', ageBand: null });
    const key = { accountId: 'a', childId: lukas.id, conceptId: CONCEPT };
    await choices.saveChildChoice({ ...key, setId: SET, symbolId: 's1' });
    await choices.saveAccountDefault({
      accountId: 'a',
      conceptId: CONCEPT,
      setId: SET,
      symbolId: 's3',
    });
    expect(await children.remove('a', lukas.id)).toBe(true);
    expect(db['child_symbol_choices']).toEqual([]);
    expect(await choices.findChoices(key)).toEqual({ account: { setId: SET, symbolId: 's3' } });
  });

  it('export lists choices and defaults by concept ID', async () => {
    const { database, children, choices } = setup();
    const lukas = await children.create('a', { nickname: 'Lukas', ageBand: null });
    const save = (conceptId: string, setId: string) =>
      Promise.all([
        choices.saveChildChoice({
          accountId: 'a',
          childId: lukas.id,
          conceptId,
          setId,
          symbolId: 's',
        }),
        choices.saveAccountDefault({ accountId: 'a', conceptId, setId, symbolId: 's' }),
      ]);
    await save('meal.lunch', 'set-a');
    await save('meal.breakfast', 'set-b');
    await save('hygiene.brush-teeth', 'set-b');
    const data = await exportAccountAuthData(database, 'a');
    const order = [
      ['hygiene.brush-teeth', 'set-b'],
      ['meal.breakfast', 'set-b'],
      ['meal.lunch', 'set-a'],
    ];
    expect(data?.children[0]?.symbolChoices.map((c) => [c.conceptId, c.setId])).toEqual(order);
    expect(data?.symbolDefaults.map((c) => [c.conceptId, c.setId])).toEqual(order);
  });

  it('export holds child choices per child and the account defaults, without IDs of rows', async () => {
    const { database, children, choices } = setup();
    const lukas = await children.create('a', { nickname: 'Lukas', ageBand: null });
    await children.create('a', { nickname: 'Anna', ageBand: null });
    await choices.saveChildChoice({
      accountId: 'a',
      childId: lukas.id,
      conceptId: CONCEPT,
      setId: SET,
      symbolId: 's1',
    });
    await choices.saveAccountDefault({
      accountId: 'a',
      conceptId: CONCEPT,
      setId: SET,
      symbolId: 's3',
    });
    const data = await exportAccountAuthData(database, 'a');
    expect(data?.children.map((c) => [c.nickname, c.symbolChoices])).toEqual([
      ['Lukas', [{ conceptId: CONCEPT, setId: SET, symbolId: 's1', chosenAt: expect.any(String) }]],
      ['Anna', []],
    ]);
    expect(data?.symbolDefaults).toEqual([
      { conceptId: CONCEPT, setId: SET, symbolId: 's3', chosenAt: expect.any(String) },
    ]);
    expect(JSON.stringify(data)).not.toContain(lukas.id);
  });

  it("export never holds a second parent's choices or defaults", async () => {
    const { database, children, choices } = setup();
    const lukas = await children.create('a', { nickname: 'Lukas', ageBand: null });
    const theirs = await children.create('b', { nickname: 'Mila', ageBand: null });
    await choices.saveChildChoice({
      accountId: 'a',
      childId: lukas.id,
      conceptId: CONCEPT,
      setId: SET,
      symbolId: 's1',
    });
    await choices.saveChildChoiceAndAccountDefault({
      accountId: 'b',
      childId: theirs.id,
      conceptId: 'meal.breakfast',
      setId: OTHER_SET,
      symbolId: 'theirs-1',
    });
    const data = await exportAccountAuthData(database, 'a');
    expect(data?.children.map((c) => [c.nickname, c.symbolChoices.length])).toEqual([['Lukas', 1]]);
    expect(data?.symbolDefaults).toEqual([]);
    const json = JSON.stringify(data);
    for (const secret of ['Mila', theirs.id, 'theirs-1', 'meal.breakfast', OTHER_SET]) {
      expect(json).not.toContain(secret);
    }
  });
});
