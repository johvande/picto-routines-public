import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConceptListError, loadConceptList, readMvpConcepts } from './concepts.js';

const CONCEPT_ID = /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$/;
const examplesDir = join(import.meta.dirname, '..', '..', 'schema', 'examples');

const entry = (id: string, label: string) => ({
  id,
  partOfDay: ['any'],
  labels: { 'nl-BE': { label, synonyms: [] } },
});

describe('MVP concept list', () => {
  it('has at least 150 concepts, each with a Dutch (nl-BE) label', async () => {
    const concepts = await readMvpConcepts();
    expect(concepts.length).toBeGreaterThanOrEqual(150);
    for (const c of concepts) expect(c.labels['nl-BE']?.label.length).toBeGreaterThan(0);
  });

  it('uses valid, unique concept IDs whose prefix is the category', async () => {
    const concepts = await readMvpConcepts();
    const ids = concepts.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of concepts) {
      expect(c.id).toMatch(CONCEPT_ID);
      expect(c.category).toBe(c.id.split('.')[0]);
    }
  });

  it('never uses one Dutch term (label or synonym) for two concepts', async () => {
    const owner = new Map<string, string>();
    const clashes: string[] = [];
    for (const c of await readMvpConcepts()) {
      const nl = c.labels['nl-BE'];
      for (const term of [nl?.label ?? '', ...(nl?.synonyms ?? [])]) {
        const key = term.toLocaleLowerCase('nl-BE');
        const prev = owner.get(key);
        if (prev && prev !== c.id) clashes.push(`${term}: ${prev}, ${c.id}`);
        owner.set(key, c.id);
      }
    }
    expect(clashes).toEqual([]);
  });

  it('covers every concept ID used by the schema examples', async () => {
    const ids = new Set((await readMvpConcepts()).map((c) => c.id));
    const used = new Set<string>();
    for (const file of readdirSync(examplesDir)) {
      const text = readFileSync(join(examplesDir, file), 'utf8');
      for (const m of text.matchAll(/"conceptId"\s*:\s*"([^"]+)"/g)) used.add(m[1] ?? '');
      for (const m of text.matchAll(/"conceptIds"\s*:\s*\[([^\]]*)\]/g)) {
        for (const id of (m[1] ?? '').matchAll(/"([^"]+)"/g)) used.add(id[1] ?? '');
      }
    }
    expect(used.size).toBeGreaterThan(0);
    expect([...used].filter((id) => !ids.has(id))).toEqual([]);
  });
});

describe('loadConceptList', () => {
  it('rejects duplicate concept IDs', () => {
    const data = {
      version: '1',
      concepts: [entry('meal.lunch', 'Middageten'), entry('meal.lunch', 'Lunch')],
    };
    expect(() => loadConceptList(data)).toThrow(ConceptListError);
  });

  it('rejects an invalid concept ID', () => {
    const data = { version: '1', concepts: [entry('Opstaan', 'Opstaan')] };
    expect(() => loadConceptList(data)).toThrow(ConceptListError);
  });

  it('rejects a concept without labels', () => {
    const data = { version: '1', concepts: [{ id: 'meal.lunch', partOfDay: [], labels: {} }] };
    expect(() => loadConceptList(data)).toThrow(ConceptListError);
  });

  it('takes the label review status from the label, then the document, then draft', () => {
    const labels = (reviewStatus?: string) => ({
      'nl-BE': { label: 'Lunch', synonyms: [], ...(reviewStatus ? { reviewStatus } : {}) },
    });
    const data = {
      reviewStatus: 'reviewed',
      concepts: [
        { id: 'meal.lunch', labels: labels() },
        { id: 'meal.soup', labels: labels('draft') },
      ],
    };
    const [lunch, soup] = loadConceptList(data);
    expect(lunch?.labels['nl-BE']?.reviewStatus).toBe('reviewed');
    expect(soup?.labels['nl-BE']?.reviewStatus).toBe('draft');
    expect(
      loadConceptList({ concepts: [{ id: 'meal.lunch', labels: labels() }] })[0]?.labels['nl-BE']
        ?.reviewStatus,
    ).toBe('draft');
    expect(() =>
      loadConceptList({ concepts: [{ id: 'meal.lunch', labels: labels('ok') }] }),
    ).toThrow(ConceptListError);
  });

  it('normalises labels and synonyms to NFC', () => {
    const nfd = 'Crème';
    const data = {
      version: '1',
      concepts: [
        { id: 'meal.dessert', partOfDay: [], labels: { 'nl-BE': { label: nfd, synonyms: [nfd] } } },
      ],
    };
    const [c] = loadConceptList(data);
    expect(c?.labels['nl-BE']?.label).toBe('Crème');
    expect(c?.labels['nl-BE']?.synonyms).toEqual(['Crème']);
    expect(c?.category).toBe('meal');
  });
});
