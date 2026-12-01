import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MemoryAssetStore,
  MemorySymbolRepository,
  importBundle,
  loadSymbolSetConfig,
  profileFor,
  readMvpConcepts,
  type BundleSymbol,
  type ConceptListEntry,
  type ImportDeps,
} from '@picto/symbols';
import { adapterFor } from '@picto/symbols/adapters';
import { beforeAll, describe, expect, it } from 'vitest';
import { UnknownLocaleError, buildKeywordIndex, type KeywordIndex } from './keyword.js';

async function memoryDeps(): Promise<ImportDeps & { repo: MemorySymbolRepository }> {
  return {
    repo: new MemorySymbolRepository(),
    assets: new MemoryAssetStore(),
    reportDir: await mkdtemp(join(tmpdir(), 'picto-retrieval-')),
    now: () => new Date('2026-10-31T00:00:00Z'),
  };
}

/** The set the test profile enables (the S-05 placeholder set), imported into memory. */
async function devSetIndex(): Promise<{ index: KeywordIndex; setId: string; setVersion: string }> {
  const [set] = profileFor(await loadSymbolSetConfig(), 'test').enabledSets;
  if (!set) throw new Error('test profile enables no symbol set');
  const deps = await memoryDeps();
  await deps.repo.upsertConcepts(await readMvpConcepts());
  await adapterFor(set.setId, deps).import({}, set.setVersion);
  return { index: await buildKeywordIndex(deps.repo, set), ...set };
}

const concept = (id: string, labels: ConceptListEntry['labels']): ConceptListEntry => ({
  id,
  category: id.split('.')[0] ?? id,
  partOfDay: [],
  deprecated: false,
  labels,
});
const label = (text: string, synonyms: string[] = []) => ({
  label: text,
  synonyms,
  reviewStatus: 'draft' as const,
});
const symbol = (
  symbolId: string,
  conceptIds: string[],
  keywords: Record<string, string[]>,
): BundleSymbol => ({
  symbolId,
  asset: { format: 'svg', bytes: new TextEncoder().encode(`<svg id="${symbolId}"/>`) },
  conceptIds,
  keywords,
  tags: { colour: 'colour' },
});
const LICENCE = {
  spdxOrName: 'CC0-1.0',
  attribution: 'Test symbols',
  commercialUseCleared: false,
};

/** A small multilingual test set: concept labels and symbol keywords in five languages. */
async function multilingualIndex(): Promise<KeywordIndex> {
  const deps = await memoryDeps();
  await deps.repo.upsertConcepts([
    concept('hygiene.brush-teeth', {
      'nl-BE': label('Tanden poetsen', ['tandenpoetsen']),
      'fr-BE': label('Se brosser les dents'),
      el: label('Βουρτσίζω τα δόντια'),
      bg: label('Мия зъбите си'),
    }),
    concept('hygiene.wash-face', {
      'fr-BE': label('Se laver le visage'),
      mt: label('Naħsel wiċċi'),
      el: label('Πλένω το πρόσωπο'),
    }),
    concept('meal.snack', {
      'fr-BE': label('Goûter'),
      mt: label('Ħobż biż-żejt'),
      bg: label('Закуска'),
    }),
    concept('meal.tea', { bg: label('Чай') }),
    concept('dressing.shoes-on', { mt: label('Ilbes iż-żarbun') }),
  ]);
  await importBundle(
    {
      set: { setId: 'test-set', setVersion: '2.0.0', name: 'Test', licence: LICENCE },
      symbols: [
        symbol('teeth', ['hygiene.brush-teeth'], { 'fr-BE': ['brosse à dents'] }),
        symbol('face', ['hygiene.wash-face'], { mt: ['ħasla tal-wiċċ'] }),
        symbol('snack', ['meal.snack'], { 'fr-BE': ['goûter', 'quatre-heures'] }),
        symbol('tea', ['meal.tea'], { bg: ['чай'] }),
        symbol('shoes', ['dressing.shoes-on'], { mt: ['żarbun'] }),
      ],
    },
    deps,
  );
  return buildKeywordIndex(deps.repo, { setId: 'test-set', setVersion: '2.0.0' });
}

describe('keyword search on the development symbol set', () => {
  let dev: Awaited<ReturnType<typeof devSetIndex>>;
  beforeAll(async () => {
    dev = await devSetIndex();
  });

  it('"tanden poetsen" finds the toothbrush symbol first, with score 1', () => {
    const [top] = dev.index.search({ label: 'tanden poetsen', locale: 'nl-BE' });
    expect(top).toEqual({
      conceptId: 'hygiene.brush-teeth',
      symbol: {
        kind: 'set',
        setId: dev.setId,
        setVersion: dev.setVersion,
        symbolId: 'hygiene--brush-teeth',
      },
      score: 1,
    });
  });

  it('ignores case, accents, punctuation and odd whitespace', () => {
    for (const text of ['TANDEN POËTSEN', '  Tanden-poetsen! ', 'tanden poetsen']) {
      const [top] = dev.index.search({ label: text, locale: 'nl-BE' });
      expect(top?.conceptId).toBe('hygiene.brush-teeth');
      expect(top?.score).toBe(1);
    }
  });

  it('finds the toothbrush through a synonym and in English', () => {
    expect(dev.index.search({ label: 'tanden kuisen', locale: 'nl-BE' })[0]?.conceptId).toBe(
      'hygiene.brush-teeth',
    );
    expect(dev.index.search({ label: 'Brush teeth', locale: 'en' })[0]?.conceptId).toBe(
      'hygiene.brush-teeth',
    );
  });

  it('matches a language without its region (nl, nl-NL)', () => {
    for (const locale of ['nl', 'nl-NL']) {
      expect(dev.index.search({ label: 'tanden poetsen', locale })[0]?.conceptId).toBe(
        'hygiene.brush-teeth',
      );
    }
  });

  it('returns one candidate per symbol and concept, ranked by score, within the limit', () => {
    const results = dev.index.search({ label: 'tanden poetsen', locale: 'nl-BE' }, { limit: 50 });
    const keys = results.map((c) => `${c.conceptId} ${c.symbol.symbolId}`);
    expect(new Set(keys).size).toBe(keys.length);
    const scores = results.map((c) => c.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    for (const s of scores) {
      expect(s).toBeGreaterThan(0);
      expect(s).toBeLessThanOrEqual(1);
    }
    expect(dev.index.search({ label: 'jas aan', locale: 'nl-BE' }, { limit: 2 })).toHaveLength(2);
  });

  // Common Dutch words that many MVP labels share, so the query gets many candidates.
  const BROAD = 'naar de het uit op aan';

  it('defaults to at most 10 candidates', () => {
    expect(dev.index.search({ label: BROAD, locale: 'nl-BE' })).toHaveLength(10);
    expect(
      dev.index.search({ label: BROAD, locale: 'nl-BE' }, { limit: 100 }).length,
    ).toBeGreaterThan(10);
  });

  it('refuses a limit that is not a positive integer', () => {
    for (const limit of [0, -1, 1.5, Number.NaN]) {
      expect(() => dev.index.search({ label: BROAD, locale: 'nl-BE' }, { limit })).toThrow(
        RangeError,
      );
    }
  });

  it('breaks score ties by concept ID, then symbol ID', () => {
    const results = dev.index.search({ label: BROAD, locale: 'nl-BE' }, { limit: 100 });
    let ties = 0;
    for (let i = 1; i < results.length; i += 1) {
      const a = results[i - 1];
      const b = results[i];
      if (!a || !b || a.score !== b.score) continue;
      ties += 1;
      const [first, second] =
        a.conceptId === b.conceptId
          ? [a.symbol.symbolId, b.symbol.symbolId]
          : [a.conceptId, b.conceptId];
      expect(first < second).toBe(true);
    }
    expect(ties).toBeGreaterThan(0);
  });

  it('gives the same answer for the same input', () => {
    const q = { label: 'jas aan', locale: 'nl-BE' };
    expect(dev.index.search(q, { limit: 20 })).toEqual(dev.index.search(q, { limit: 20 }));
  });

  it('returns nothing for an empty label or a word no term contains', () => {
    expect(dev.index.search({ label: '', locale: 'nl-BE' })).toEqual([]);
    expect(dev.index.search({ label: ' ?! ', locale: 'nl-BE' })).toEqual([]);
    expect(dev.index.search({ label: 'xylofoon', locale: 'nl-BE' })).toEqual([]);
  });

  it('refuses a locale outside the registry or a malformed tag', () => {
    expect(() => dev.index.search({ label: 'tanden', locale: 'tlh' })).toThrow(UnknownLocaleError);
    expect(() => dev.index.search({ label: 'tanden', locale: 'not a locale' })).toThrow(
      UnknownLocaleError,
    );
  });

  it('collates by the registry language: regions, variants and extensions change nothing', () => {
    const expected = dev.index.search({ label: BROAD, locale: 'nl-BE' }, { limit: 100 });
    for (const locale of ['nl-ZZ', 'nl-1994', 'nl-BE-x-abc1', 'nl-u-kn-true-co-phonebk']) {
      expect(dev.index.search({ label: BROAD, locale }, { limit: 100 })).toEqual(expected);
    }
  });

  it('a locale in the registry without terms gives no candidates', () => {
    expect(dev.index.search({ label: 'tanden poetsen', locale: 'de' })).toEqual([]);
  });

  // Retrieval eval misses ret-nl-024 and ret-nl-025: words that many terms share ("naar",
  // "de") outweighed the one word that names the activity. Only the swimming-lesson symbol
  // has the word "zwemles", and only the youth-movement symbol has "chiro".
  it.each([
    ['naar de zwemles', 'sport.swimming-lesson'],
    ['naar de chiro', 'social.youth-movement'],
  ])('"%s": the rare word decides, not the common words around it', (text, conceptId) => {
    const [top] = dev.index.search({ label: text, locale: 'nl-BE' });
    expect(top?.conceptId).toBe(conceptId);
  });
  // Eval miss ret-nl-030 (QA1-5): Flemish parents say "goûter" for the afternoon snack.
  it('finds the snack for "goûter eten", a French word in Flemish Dutch', () => {
    const [top] = dev.index.search({ label: 'goûter eten', locale: 'nl-BE' });
    expect(top?.conceptId).toBe('meal.snack');
  });
});

describe('keyword search across scripts and special letters', () => {
  let index: KeywordIndex;
  beforeAll(async () => {
    index = await multilingualIndex();
  });

  const top = (text: string, locale: string) => index.search({ label: text, locale })[0];

  it('French: accents and case ignored, symbol keywords and concept labels both count', () => {
    expect(top('SE BROSSER LES DENTS', 'fr-BE')).toMatchObject({
      conceptId: 'hygiene.brush-teeth',
      symbol: { symbolId: 'teeth' },
      score: 1,
    });
    expect(top('brosse a dents', 'fr-BE')).toMatchObject({
      conceptId: 'hygiene.brush-teeth',
      symbol: { symbolId: 'teeth' },
      score: 1,
    });
    expect(top('gouter', 'fr-BE')).toMatchObject({ conceptId: 'meal.snack', score: 1 });
    expect(top('quatre heures', 'fr')).toMatchObject({ conceptId: 'meal.snack', score: 1 });
  });

  it('Maltese: ħ, ġ, ċ, ż and għ match with and without diacritics and in upper case', () => {
    expect(top('NAĦSEL WIĊĊI', 'mt')).toMatchObject({ conceptId: 'hygiene.wash-face', score: 1 });
    expect(top('nahsel wicci', 'mt')).toMatchObject({ conceptId: 'hygiene.wash-face', score: 1 });
    expect(top('hasla tal-wicc', 'mt')).toMatchObject({ conceptId: 'hygiene.wash-face' });
    expect(top('hobz biz-zejt', 'mt')).toMatchObject({ conceptId: 'meal.snack', score: 1 });
    expect(top('ŻARBUN', 'mt')).toMatchObject({ conceptId: 'dressing.shoes-on', score: 1 });
  });

  it('Greek: tonos, case and final sigma ignored', () => {
    expect(top('ΒΟΥΡΤΣΙΖΩ ΤΑ ΔΟΝΤΙΑ', 'el')).toMatchObject({
      conceptId: 'hygiene.brush-teeth',
      score: 1,
    });
    expect(top('πλενω το προσωπο', 'el')).toMatchObject({
      conceptId: 'hygiene.wash-face',
      score: 1,
    });
  });

  it('Bulgarian Cyrillic: case ignored, й kept apart from и', () => {
    expect(top('МИЯ ЗЪБИТЕ СИ', 'bg')).toMatchObject({ conceptId: 'hygiene.brush-teeth' });
    expect(top('ЧАЙ', 'bg')).toMatchObject({ conceptId: 'meal.tea', score: 1 });
    expect(index.search({ label: 'чаи', locale: 'bg' })).toEqual([]);
  });

  it('ranks the exact phrase above a partial one', () => {
    const results = index.search({ label: 'Se laver le visage', locale: 'fr-BE' });
    expect(results[0]).toMatchObject({ conceptId: 'hygiene.wash-face', score: 1 });
    const brush = results.find((c) => c.conceptId === 'hygiene.brush-teeth');
    expect(brush?.score).toBeGreaterThan(0);
    expect(brush?.score).toBeLessThan(1);
  });

  it('decomposed (NFD) input finds NFC terms', () => {
    expect(top('Goûter', 'fr-BE')).toMatchObject({ conceptId: 'meal.snack', score: 1 });
    expect(top('Naħsel wiċċi', 'mt')).toMatchObject({
      conceptId: 'hygiene.wash-face',
      score: 1,
    });
  });

  it('only uses terms of the query language', () => {
    expect(index.search({ label: 'tanden poetsen', locale: 'fr-BE' })).toEqual([]);
    expect(index.search({ label: 'goûter', locale: 'mt' })).toEqual([]);
  });
});

describe('buildKeywordIndex', () => {
  it('reads only the requested set version', async () => {
    const deps = await memoryDeps();
    await deps.repo.upsertConcepts([concept('meal.tea', { bg: label('Чай') })]);
    for (const setVersion of ['1.0.0', '2.0.0']) {
      await importBundle(
        {
          set: { setId: 'test-set', setVersion, name: 'Test', licence: LICENCE },
          symbols: [symbol(`tea-${setVersion}`, ['meal.tea'], { bg: ['чай'] })],
        },
        deps,
      );
    }
    const index = await buildKeywordIndex(deps.repo, { setId: 'test-set', setVersion: '1.0.0' });
    expect(index.search({ label: 'чай', locale: 'bg' }).map((c) => c.symbol)).toEqual([
      { kind: 'set', setId: 'test-set', setVersion: '1.0.0', symbolId: 'tea-1.0.0' },
    ]);
  });

  it('skips labels of deprecated concepts but keeps the symbol keywords', async () => {
    const deps = await memoryDeps();
    await deps.repo.upsertConcepts([
      { ...concept('meal.old-tea', { bg: label('Стар чай') }), deprecated: true },
    ]);
    await importBundle(
      {
        set: { setId: 'test-set', setVersion: '1.0.0', name: 'Test', licence: LICENCE },
        symbols: [symbol('tea', ['meal.old-tea'], { bg: ['билков'] })],
      },
      deps,
    );
    const index = await buildKeywordIndex(deps.repo, { setId: 'test-set', setVersion: '1.0.0' });
    expect(index.search({ label: 'стар чай', locale: 'bg' })).toEqual([]);
    expect(index.search({ label: 'билков', locale: 'bg' })).toHaveLength(1);
  });
});
