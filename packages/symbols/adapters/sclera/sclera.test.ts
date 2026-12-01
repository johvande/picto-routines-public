import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryAssetStore } from '../../src/assets.js';
import { readMvpConcepts, type ConceptListEntry } from '../../src/concepts.js';
import { MemorySymbolRepository } from '../../src/repository.js';
import { loadSymbolSetConfig, profileFor } from '../../src/symbol-sets-config.js';
import { ADAPTERS } from '../index.js';
import {
  SCLERA_LICENCE,
  SCLERA_NAME,
  SCLERA_SET_ID,
  SCLERA_VERSION,
  conceptMapIssues,
  createScleraAdapter,
  keywordsFor,
  readConceptMap,
  scleraName,
  symbolIdForFile,
} from './index.js';
import { writeSyntheticBundle } from './synthetic-bundle.js';

const concepts = await readMvpConcepts();
const concept = (id: string): ConceptListEntry => {
  const found = concepts.find((c) => c.id === id);
  if (!found) throw new Error(`no concept ${id}`);
  return found;
};

describe('Sclera licence and set (PIC-07, PIC-08)', () => {
  it('is fixed in the adapter: CC BY-NC 2.0 BE, credit to www.sclera.be, not cleared, not modifiable', () => {
    expect(SCLERA_SET_ID).toBe('sclera');
    expect(SCLERA_VERSION).toBe('nl-2026-11-02');
    expect(SCLERA_NAME).toBe('Sclera pictogrammen (NL)');
    expect(SCLERA_LICENCE).toEqual({
      spdxOrName: 'CC-BY-NC-2.0-BE',
      attribution: 'Pictogrammen: Sclera vzw, www.sclera.be',
      sourceUrl: 'https://www.sclera.be/nl/picto/copyright',
      commercialUseCleared: false,
      modificationAllowed: false,
    });
  });

  it('is registered in the adapter registry and exposes its licence', () => {
    const create = ADAPTERS[SCLERA_SET_ID];
    expect(create).toBeDefined();
    const deps = {
      repo: new MemorySymbolRepository(),
      assets: new MemoryAssetStore(),
      reportDir: '/tmp',
    };
    expect(create?.(deps).licence).toEqual(SCLERA_LICENCE);
  });

  it('is the development set; test stays on the fixture set, release profiles enable nothing', async () => {
    const config = await loadSymbolSetConfig();
    const dev = profileFor(config, 'development');
    expect(dev).toEqual({
      release: false,
      enabledSets: [{ setId: SCLERA_SET_ID, setVersion: SCLERA_VERSION }],
    });
    expect(profileFor(config, 'test').enabledSets.map((s) => s.setId)).not.toContain(SCLERA_SET_ID);
    for (const name of ['staging', 'production']) {
      expect(profileFor(config, name).enabledSets).toEqual([]);
    }
  });
});

describe('symbolIdForFile', () => {
  it('drops the extension, lower-cases and joins words with hyphens', () => {
    expect(symbolIdForFile('tanden poetsen.png')).toBe('tanden-poetsen');
    expect(symbolIdForFile('tanden poetsen 7.png')).toBe('tanden-poetsen-7');
    expect(symbolIdForFile('WC.png')).toBe('wc');
    expect(symbolIdForFile('naar groep lunch.PNG')).toBe('naar-groep-lunch');
  });

  it('strips accents so IDs stay ASCII (NFC and NFD input alike)', () => {
    expect(symbolIdForFile('kopiëren verkleinen 2.png')).toBe('kopieren-verkleinen-2');
    expect(symbolIdForFile('crème.png')).toBe('creme');
    expect(symbolIdForFile('crème.png')).toBe('creme');
  });

  it('turns other punctuation into single hyphens and trims them', () => {
    expect(symbolIdForFile('16+.png')).toBe('16');
    expect(symbolIdForFile('ja  /  nee.png')).toBe('ja-nee');
  });
});

describe('scleraName', () => {
  it('is the file name without extension and without a trailing variant number', () => {
    expect(scleraName('tanden poetsen.png')).toBe('tanden poetsen');
    expect(scleraName('afdrogen 2.png')).toBe('afdrogen');
    expect(scleraName('Hond eten geven 3.PNG')).toBe('Hond eten geven');
    expect(scleraName('1 2 3 piano.png')).toBe('1 2 3 piano');
  });
});

describe('keywordsFor', () => {
  it('puts the concept label first (step names use keywords[0], W-11), then synonyms, then the Sclera name', () => {
    expect(keywordsFor(concept('daily.get-up'), 'bed opstaan.png')).toEqual({
      'nl-BE': ['Opstaan', 'uit bed komen', 'bed opstaan'],
      en: ['Get up'],
    });
  });

  it('drops a Sclera name that repeats the label or a synonym, case-insensitively', () => {
    expect(keywordsFor(concept('hygiene.brush-teeth'), 'tanden poetsen.png')['nl-BE']).toEqual([
      'Tanden poetsen',
      'tandenpoetsen',
      'tanden kuisen',
    ]);
    expect(keywordsFor(concept('hygiene.toilet'), 'WC.png')['nl-BE']).toEqual([
      'Naar het toilet',
      'plassen',
      'naar de wc',
      'wc',
      'grote boodschap',
    ]);
  });
});

describe('committed concept map', () => {
  it('maps only known MVP concepts, each to one distinct PNG file', async () => {
    const map = await readConceptMap();
    expect(conceptMapIssues(map, concepts)).toEqual([]);
    expect(Object.keys(map).length).toBeGreaterThan(150);
  });

  it('never picks a "not allowed" (rood, kruis rood) or a green/empty variant', async () => {
    const map = await readConceptMap();
    for (const file of Object.values(map)) {
      const words = scleraName(file).toLocaleLowerCase('nl-BE').split(' ');
      for (const word of ['rood', 'kruis', 'groenrood', 'groen', 'leeg']) {
        expect(words, file).not.toContain(word);
      }
    }
  });

  it('has symbol IDs that do not collide', async () => {
    const ids = Object.values(await readConceptMap()).map(symbolIdForFile);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // Runs only on a machine with the real bundle (never in CI): every mapped file exists.
  const bundle = process.env['PICTO_SCLERA_BUNDLE_DIR'];
  it.skipIf(!bundle || !existsSync(bundle))(
    'names files that exist in the real bundle',
    async () => {
      const names = new Set(readdirSync(bundle ?? '').map((n) => n.normalize('NFC')));
      const missing = Object.values(await readConceptMap()).filter((f) => !names.has(f));
      expect(missing).toEqual([]);
    },
  );
});

describe('conceptMapIssues', () => {
  it('reports unknown concepts, duplicate files, refused variants and non-PNG files', () => {
    const issues = conceptMapIssues(
      {
        'daily.get-up': 'bed opstaan.png',
        'daily.wake-up': 'bed opstaan.png',
        'no.such-concept': 'x.png',
        'hygiene.toilet': 'WC kruis rood.png',
        'hygiene.shower': 'douchen rood.png',
        'meal.eat': 'eten.jpg',
      },
      concepts,
    );
    expect(issues).toEqual([
      'daily.wake-up: file bed opstaan.png is already used by daily.get-up',
      'no.such-concept: not an MVP concept',
      'hygiene.toilet: WC kruis rood.png is a "not allowed" picture',
      'hygiene.shower: douchen rood.png is a "not allowed" picture',
      'meal.eat: eten.jpg is not a PNG file',
    ]);
  });

  it('refuses green ("groen") and empty ("leeg") variants', () => {
    expect(
      conceptMapIssues(
        { 'hygiene.toilet': 'WC groen.png', 'hygiene.shower': 'douchen leeg.png' },
        concepts,
      ),
    ).toEqual([
      'hygiene.toilet: WC groen.png is a green or empty variant',
      'hygiene.shower: douchen leeg.png is a green or empty variant',
    ]);
  });

  it('does not refuse words that merely contain "groen" or "leeg" (groenten, leegmaken)', () => {
    expect(
      conceptMapIssues(
        { 'meal.vegetables': 'groenten.png', 'daily.tidy-up': 'vaatwas leegmaken.png' },
        concepts,
      ).filter((i) => i.includes('variant')),
    ).toEqual([]);
  });

  it('does not refuse words that merely contain "rood" (brood)', () => {
    expect(conceptMapIssues({ 'meal.sandwiches': 'brood.png' }, concepts)).toEqual([]);
  });
});

describe('Sclera adapter import (synthetic bundle)', () => {
  const MAP = {
    'daily.get-up': 'bed opstaan.png',
    'hygiene.toilet': 'WC.PNG',
    'hygiene.sunscreen': 'zonnecrème.png',
  };

  async function setup(map: Record<string, string> = MAP, files: string[] = Object.values(map)) {
    const repo = new MemorySymbolRepository();
    await repo.upsertConcepts(concepts);
    const assets = new MemoryAssetStore();
    const reportDir = await mkdtemp(join(tmpdir(), 'sclera-report-'));
    const source = await mkdtemp(join(tmpdir(), 'sclera-bundle-'));
    // Unmapped files sit next to the mapped ones, like in the real bundle.
    await writeSyntheticBundle(source, [...files, 'tanden poetsen 7.png', 'WC rood.png']);
    const mapPath = join(reportDir, 'map.json');
    await writeFile(mapPath, JSON.stringify({ concepts: map }));
    const adapter = createScleraAdapter({ repo, assets, reportDir }, { conceptMapPath: mapPath });
    return { repo, assets, source, adapter };
  }

  it('imports one bw PNG record per mapped concept with the fixed licence', async () => {
    const { repo, assets, source, adapter } = await setup();
    const report = await adapter.import({ path: source }, SCLERA_VERSION);
    expect(report.counts).toMatchObject({
      symbols: 3,
      stored: 3,
      unmapped: 0,
      reviewedMappings: 0,
    });
    expect(report.licence).toEqual(SCLERA_LICENCE);
    const records = await repo.listSymbols(SCLERA_SET_ID, SCLERA_VERSION);
    expect(records.map((r) => r.symbolId)).toEqual(['bed-opstaan', 'wc', 'zonnecreme']);
    const wc = records.find((r) => r.symbolId === 'wc');
    expect(wc).toMatchObject({
      conceptIds: ['hygiene.toilet'],
      licence: SCLERA_LICENCE,
      asset: { format: 'png', path: 'symbols/sclera/nl-2026-11-02/wc.png' },
      tags: { category: 'hygiene', colour: 'bw', partOfDay: concept('hygiene.toilet').partOfDay },
    });
    expect(wc?.keywords['nl-BE']?.[0]).toBe('Naar het toilet');
    expect(assets.objects.has('sclera/nl-2026-11-02/wc.png')).toBe(true);
    const mappings = await repo.listMappings(SCLERA_SET_ID, SCLERA_VERSION);
    expect(mappings.every((m) => m.method === 'adapter' && !m.reviewed)).toBe(true);
    expect(report.conceptsWithoutSymbols['nl-BE']).toContain('hygiene.brush-teeth');
    expect(report.conceptsWithoutSymbols['nl-BE']).not.toContain('daily.get-up');
  });

  it('keeps the asset bytes exactly as in the bundle (no recolouring)', async () => {
    const { assets, source, adapter } = await setup();
    await adapter.import({ path: source }, SCLERA_VERSION);
    const { readFile } = await import('node:fs/promises');
    const original = new Uint8Array(await readFile(join(source, 'bed opstaan.png')));
    expect(assets.objects.get('sclera/nl-2026-11-02/bed-opstaan.png')?.body).toEqual(original);
  });

  it('needs a source directory: there is no bundle in the repo', async () => {
    const { adapter } = await setup();
    await expect(adapter.import({}, SCLERA_VERSION)).rejects.toThrow(/--source/);
  });

  it('fails clearly when the source directory does not exist', async () => {
    const { adapter } = await setup();
    await expect(
      adapter.import({ path: join(tmpdir(), 'no-such-sclera-bundle') }, SCLERA_VERSION),
    ).rejects.toThrow(/bundle directory not found/);
  });

  it('fails, naming the file, when a mapped file is missing from the bundle', async () => {
    const { adapter, source } = await setup(MAP, ['bed opstaan.png', 'WC.PNG']);
    await expect(adapter.import({ path: source }, SCLERA_VERSION)).rejects.toThrow(
      /file not found in bundle: zonnecrème\.png/,
    );
  });

  it('fails when two mapped files give the same symbol ID', async () => {
    // Distinct names on any file system, same ID after slugging.
    const { adapter, source } = await setup({
      'daily.get-up': 'bed opstaan.png',
      'daily.wake-up': 'bed  opstaan.png',
    });
    await expect(adapter.import({ path: source }, SCLERA_VERSION)).rejects.toThrow(
      /symbol ID bed-opstaan collides/,
    );
  });

  it('refuses a mapped file that is not a PNG image', async () => {
    const { adapter, source } = await setup();
    await writeFile(join(source, 'WC.PNG'), 'not a png');
    await expect(adapter.import({ path: source }, SCLERA_VERSION)).rejects.toThrow(/not a PNG/);
  });

  it('refuses a concept map with problems before reading any file', async () => {
    const { adapter, source } = await setup({ 'hygiene.toilet': 'WC rood.png' });
    await expect(adapter.import({ path: source }, SCLERA_VERSION)).rejects.toThrow(
      /concept map.*not allowed/,
    );
  });
});
