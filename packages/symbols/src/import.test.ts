import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateSymbol } from '@picto/schema';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryAssetStore, sha256Hex } from './assets.js';
import type { ConceptListEntry } from './concepts.js';
import {
  ImportConflictError,
  ImportValidationError,
  importBundle,
  reportFileName,
} from './import.js';
import { MemorySymbolRepository } from './repository.js';
import type { BundleSymbol, SymbolBundle } from './types.js';

const svg = (text: string) => new TextEncoder().encode(`<svg>${text}</svg>`);

const concept = (id: string, nl: string, synonyms: string[] = []): ConceptListEntry => ({
  id,
  category: id.split('.')[0] ?? id,
  partOfDay: [],
  deprecated: false,
  labels: {
    'nl-BE': { label: nl, synonyms, reviewStatus: 'draft' },
    en: { label: id, synonyms: [], reviewStatus: 'draft' },
  },
});

const concepts = [
  concept('meal.breakfast', 'Ontbijt'),
  concept('hygiene.brush-teeth', 'Tanden poetsen', ['tandenpoetsen']),
  concept('dressing.coat-on', 'Jas aan'),
];

const symbol = (symbolId: string, extra: Partial<BundleSymbol> = {}): BundleSymbol => ({
  symbolId,
  asset: { format: 'svg', bytes: svg(symbolId) },
  keywords: { 'nl-BE': [symbolId] },
  tags: { colour: 'colour' },
  ...extra,
});

const bundle = (symbols: BundleSymbol[], setVersion = '1.0.0'): SymbolBundle => ({
  set: {
    setId: 'test-set',
    setVersion,
    name: 'Test set',
    licence: { spdxOrName: 'CC0-1.0', attribution: 'Test symbols', commercialUseCleared: false },
  },
  symbols,
});

const baseSymbols = () => [
  symbol('ontbijt', { conceptIds: ['meal.breakfast'], mappingReviewed: true }),
  // Keyword mapping: different case, matches a synonym.
  symbol('poetsen', { keywords: { 'nl-BE': ['TANDENPOETSEN'] } }),
];

let repo: MemorySymbolRepository;
let assets: MemoryAssetStore;
let reportDir: string;
const now = () => new Date('2026-10-31T09:00:00.000Z');
const deps = () => ({ repo, assets, reportDir, now });

beforeEach(async () => {
  repo = new MemorySymbolRepository();
  assets = new MemoryAssetStore();
  reportDir = await mkdtemp(join(tmpdir(), 'symbols-report-'));
  await repo.upsertConcepts(concepts);
});

describe('importBundle', () => {
  it('writes assets, valid records and mappings, and the report', async () => {
    const report = await importBundle(bundle(baseSymbols()), deps());

    expect(report.run).toEqual({ outcome: 'imported', assetsWritten: 2, assetsUnchanged: 0 });
    expect(report.counts).toEqual({
      symbols: 2,
      stored: 2,
      unmapped: 0,
      mappings: 2,
      reviewedMappings: 1,
    });
    expect(report.importedAt).toBe('2026-10-31T09:00:00.000Z');
    expect(report.sourceChecksum).toMatch(/^[0-9a-f]{64}$/);

    const record = await repo.getSymbol({
      setId: 'test-set',
      setVersion: '1.0.0',
      symbolId: 'ontbijt',
    });
    expect(validateSymbol(record).ok).toBe(true);
    expect(record?.asset).toEqual({
      path: 'symbols/test-set/1.0.0/ontbijt.svg',
      format: 'svg',
      sha256: sha256Hex(svg('ontbijt')),
    });
    expect(record?.tags.category).toBe('meal');
    expect(assets.objects.get('test-set/1.0.0/ontbijt.svg')?.contentType).toBe('image/svg+xml');

    const file = JSON.parse(
      await readFile(join(reportDir, reportFileName('test-set', '1.0.0')), 'utf8'),
    );
    expect(file.run).toBeUndefined();
    expect(file.counts).toEqual(report.counts);
  });

  it('maps by keyword (NFC, case-insensitive, same language) when the adapter gives no concepts', async () => {
    await importBundle(bundle(baseSymbols()), deps());
    const ref = { setId: 'test-set', setVersion: '1.0.0', symbolId: 'poetsen' };
    expect(await repo.conceptsFor(ref)).toEqual(['hygiene.brush-teeth']);
  });

  it('matches NFD keywords against NFC labels', async () => {
    await repo.upsertConcepts([concept('meal.dessert', 'Crème')]);
    const report = await importBundle(
      bundle([symbol('creme', { keywords: { 'nl-BE': ['crème'] } })]),
      deps(),
    );
    expect(report.counts.unmapped).toBe(0);
    const stored = await repo.getSymbol({
      setId: 'test-set',
      setVersion: '1.0.0',
      symbolId: 'creme',
    });
    expect(stored?.keywords['nl-BE']).toEqual(['crème']);
  });

  it('reports symbols it cannot map and does not store them', async () => {
    const report = await importBundle(bundle([...baseSymbols(), symbol('raadsel')]), deps());
    expect(report.unmappedSymbols).toEqual(['raadsel']);
    expect(report.counts).toMatchObject({ symbols: 3, stored: 2, unmapped: 1 });
    expect(
      await repo.getSymbol({ setId: 'test-set', setVersion: '1.0.0', symbolId: 'raadsel' }),
    ).toBeUndefined();
  });

  it('lists concepts without a symbol per locale', async () => {
    const report = await importBundle(bundle(baseSymbols()), deps());
    expect(report.conceptsWithoutSymbols).toEqual({
      en: ['dressing.coat-on', 'hygiene.brush-teeth', 'meal.breakfast'],
      'nl-BE': ['dressing.coat-on'],
    });
  });

  it('changes nothing on a rerun and writes a byte-identical report', async () => {
    await importBundle(bundle(baseSymbols()), deps());
    const file = join(reportDir, reportFileName('test-set', '1.0.0'));
    const first = await readFile(file, 'utf8');
    const writes = assets.writes;

    const later = { ...deps(), now: () => new Date('2027-01-01T00:00:00.000Z') };
    const report = await importBundle(bundle(baseSymbols()), later);

    expect(report.run).toEqual({ outcome: 'unchanged', assetsWritten: 0, assetsUnchanged: 0 });
    expect(report.importedAt).toBe('2026-10-31T09:00:00.000Z');
    expect(assets.writes).toBe(writes);
    expect(await readFile(file, 'utf8')).toBe(first);
  });

  it('reports the stored mappings on a rerun and flags ones the concept list has outgrown', async () => {
    const first = await importBundle(bundle(baseSymbols()), deps());
    expect(first.mappingsOutOfDate).toEqual([]);
    // A label review adds a synonym that would now also match the keyword-mapped symbol.
    await repo.upsertConcepts([concept('hygiene.teeth', 'Tanden', ['tandenpoetsen'])]);

    const rerun = await importBundle(bundle(baseSymbols()), deps());
    expect(rerun.run.outcome).toBe('unchanged');
    expect(rerun.counts.mappings).toBe(2);
    expect(rerun.mappingsOutOfDate).toEqual(['poetsen']);
    const ref = { setId: 'test-set', setVersion: '1.0.0', symbolId: 'poetsen' };
    expect(await repo.conceptsFor(ref)).toEqual(['hygiene.brush-teeth']);
  });

  it('rejects unsafe set versions and symbol IDs before anything is written', async () => {
    await expect(importBundle(bundle(baseSymbols(), '../x'), deps())).rejects.toThrow(
      ImportValidationError,
    );
    const odd = [symbol('a b/c', { conceptIds: ['meal.breakfast'] })];
    await expect(importBundle(bundle(odd), deps())).rejects.toThrow(ImportValidationError);
    expect(assets.writes).toBe(0);
  });

  it('rejects a malformed keyword locale with a validation error', async () => {
    const symbols = [symbol('x', { keywords: { nl_BE: ['ontbijt'] } })];
    await expect(importBundle(bundle(symbols), deps())).rejects.toThrow(ImportValidationError);
  });

  it('trims keywords and collapses inner whitespace before matching', async () => {
    const symbols = [symbol('jas', { keywords: { 'nl-BE': ['  Jas   aan '] } })];
    const report = await importBundle(bundle(symbols), deps());
    expect(report.counts.unmapped).toBe(0);
  });

  it('gives the same checksum whatever the symbol order', async () => {
    const a = await importBundle(bundle(baseSymbols()), deps());
    const b = await importBundle(bundle(baseSymbols().reverse()), deps());
    expect(b.sourceChecksum).toBe(a.sourceChecksum);
    expect(b.run.outcome).toBe('unchanged');
  });

  it('refuses a changed bundle under an already imported version', async () => {
    await importBundle(bundle(baseSymbols()), deps());
    const changed = baseSymbols().map((s) => ({
      ...s,
      asset: { ...s.asset, bytes: svg(`${s.symbolId}-v2`) },
    }));
    await expect(importBundle(bundle(changed), deps())).rejects.toThrow(ImportConflictError);
    expect(assets.objects.get('test-set/1.0.0/ontbijt.svg')?.sha256).toBe(
      sha256Hex(svg('ontbijt')),
    );
  });

  it('finishes an import whose assets were already uploaded by a failed earlier run', async () => {
    await assets.put('test-set/1.0.0/ontbijt.svg', svg('ontbijt'), 'image/svg+xml');
    const report = await importBundle(bundle(baseSymbols()), deps());
    expect(report.run).toEqual({ outcome: 'imported', assetsWritten: 1, assetsUnchanged: 1 });
  });

  it('fails on an unknown concept ID and writes nothing', async () => {
    const symbols = [symbol('x', { conceptIds: ['meal.unknown'] })];
    await expect(importBundle(bundle(symbols), deps())).rejects.toThrow(ImportValidationError);
    expect(assets.writes).toBe(0);
  });

  it('fails on a record that breaks the symbol schema and writes nothing', async () => {
    const symbols = [
      symbol('lang', { conceptIds: ['meal.breakfast'], keywords: { 'nl-BE': ['x'.repeat(81)] } }),
    ];
    await expect(importBundle(bundle(symbols), deps())).rejects.toThrow(ImportValidationError);
    expect(assets.writes).toBe(0);
    expect(await repo.findSet('test-set', '1.0.0')).toBeUndefined();
  });

  it('fails on duplicate symbol IDs', async () => {
    const symbols = [...baseSymbols(), symbol('ontbijt', { conceptIds: ['meal.breakfast'] })];
    await expect(importBundle(bundle(symbols), deps())).rejects.toThrow(ImportValidationError);
  });
});
