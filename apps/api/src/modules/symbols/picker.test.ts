// Symbol picker route (S-23, A11Y-02, PIC-04): browse by category without typing, or search
// by word, over the enabled sets. Public licensed data only, like the credits route.
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import {
  PICKER_LIMIT,
  registerSymbolPickerRoutes,
  searchKey,
  type PickerEntry,
  type SymbolPickerSource,
} from './index.js';

const entry = (
  symbolId: string,
  conceptId: string,
  name: string,
  terms: string[] = [],
): PickerEntry => ({
  conceptId,
  category: conceptId.split('.')[0] ?? '',
  ref: { setId: 'test-set', setVersion: '1.0.0', symbolId },
  name,
  terms: [name, ...terms],
  imageUrl: null,
});

const ENTRIES = [
  entry('brush-teeth', 'hygiene.brush-teeth', 'Tanden poetsen'),
  entry('wash-hands', 'hygiene.wash-hands', 'Handen wassen'),
  entry('bath', 'hygiene.bath', 'Bad', ['in bad gaan']),
  entry('cafe', 'place.cafe', 'Café'),
  entry('get-up', 'daily.get-up', 'Opstaan', ['uit bed komen']),
  entry('ballet', 'sport.ballet', 'Ballet'),
];

function setup(source?: SymbolPickerSource) {
  const locales: string[] = [];
  const app = Fastify();
  registerSymbolPickerRoutes(
    app,
    source ?? {
      list: async (locale) => {
        locales.push(locale);
        return ENTRIES;
      },
    },
  );
  const get = (query: string) => app.inject({ method: 'GET', url: `/v1/symbols/picker?${query}` });
  return { app, get, locales };
}

type Answer = {
  categories: { id: string; count: number }[];
  results: { conceptId: string; name: string; ref: unknown; imageUrl: string | null }[];
};

describe('searchKey', () => {
  it('ignores case and accents, also in other scripts', () => {
    expect(searchKey('Café', 'nl-BE')).toBe(searchKey('cafe', 'nl-BE'));
    expect(searchKey('ΚΑΦΈΣ', 'el-GR')).toBe(searchKey('καφες', 'el-GR'));
    expect(searchKey('Ёлка', 'bg-BG')).toBe(searchKey('елка', 'bg-BG'));
  });
});

describe('GET /v1/symbols/picker', () => {
  it('lists the categories with counts, sorted, and no results without a query', async () => {
    const { get, locales } = setup();
    const res = await get('locale=nl-BE');
    expect(res.statusCode).toBe(200);
    expect(res.json<Answer>()).toEqual({
      categories: [
        { id: 'daily', count: 1 },
        { id: 'hygiene', count: 3 },
        { id: 'place', count: 1 },
        { id: 'sport', count: 1 },
      ],
      results: [],
    });
    expect(locales).toEqual(['nl-BE']);
  });

  it('browses one category, sorted by name in the locale, without search terms', async () => {
    const { get } = setup();
    const res = await get('locale=nl-BE&category=hygiene');
    expect(res.json<Answer>().results).toEqual([
      {
        conceptId: 'hygiene.bath',
        category: 'hygiene',
        ref: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'bath' },
        name: 'Bad',
        imageUrl: null,
      },
      expect.objectContaining({ name: 'Handen wassen' }),
      expect.objectContaining({ name: 'Tanden poetsen' }),
    ]);
  });

  it('searches names and other words, ignoring case and accents', async () => {
    const { get } = setup();
    const names = async (q: string) =>
      (await get(`locale=nl-BE&q=${encodeURIComponent(q)}`))
        .json<Answer>()
        .results.map((r) => r.name);
    expect(await names('BAD')).toEqual(['Bad']);
    expect(await names('uit bed')).toEqual(['Opstaan']);
    expect(await names('cafe')).toEqual(['Café']);
    expect(await names('  tanden ')).toEqual(['Tanden poetsen']);
    expect(await names('fiets')).toEqual([]);
  });

  it('searches within a category when both are given', async () => {
    const { get } = setup();
    const res = await get('locale=nl-BE&q=bad&category=hygiene');
    expect(res.json<Answer>().results.map((r) => r.name)).toEqual(['Bad']);
  });

  it(`answers at most ${PICKER_LIMIT} results`, async () => {
    const many = Array.from({ length: PICKER_LIMIT + 5 }, (_, i) =>
      entry(`s${i}`, `play.item-${i}`, `Spel ${String(i).padStart(3, '0')}`),
    );
    const { get } = setup({ list: async () => many });
    const res = await get('locale=nl-BE&category=play');
    expect(res.json<Answer>().results).toHaveLength(PICKER_LIMIT);
  });

  it('canonicalises the locale', async () => {
    const { get, locales } = setup();
    await get('locale=nl-be');
    expect(locales).toEqual(['nl-BE']);
  });

  it.each([
    ['no locale', ''],
    ['a bad locale', 'locale=not%20a%20tag'],
    ['a bad category', 'locale=nl-BE&category=Hygiene%20x'],
    ['a long query', `locale=nl-BE&q=${'a'.repeat(81)}`],
    ['a repeated parameter', 'locale=nl-BE&q=a&q=b'],
  ])('refuses %s (400)', async (_label, query) => {
    const { get } = setup();
    const res = await get(query);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid-picker-query' });
  });

  it('answers 503 symbols-unavailable without a source or when it fails', async () => {
    const none = Fastify();
    registerSymbolPickerRoutes(none, undefined);
    expect(
      (await none.inject({ method: 'GET', url: '/v1/symbols/picker?locale=nl-BE' })).json(),
    ).toEqual({ error: 'symbols-unavailable' });
    const { get } = setup({ list: () => Promise.reject(new Error('db down')) });
    const res = await get('locale=nl-BE');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'symbols-unavailable' });
  });
});
