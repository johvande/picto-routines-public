import { describe, expect, it } from 'vitest';
import { loadMvpVocabulary } from './testing/vocabulary.js';
import {
  VocabularyError,
  conceptTermIndex,
  localisedConceptList,
  normaliseTerm,
  vocabularyFromConceptList,
} from './vocabulary.js';

// LLM-09 closed vocabulary: stage 1 may only answer with these concept IDs.

const list = (concepts: unknown[]) => ({ version: '1.0.0', concepts });
const concept = (id: string, en: string | undefined, extra: object = {}) => ({
  id,
  labels: { 'nl-BE': { label: 'x' }, ...(en === undefined ? {} : { en: { label: en } }) },
  ...extra,
});

describe('vocabularyFromConceptList', () => {
  it('keeps live concepts with their canonical English label, sorted by ID', () => {
    const v = vocabularyFromConceptList(
      list([
        concept('meal.breakfast', 'Breakfast'),
        concept('daily.get-up', 'Get up'),
        concept('daily.old', 'Old', { deprecated: true, replacedBy: 'daily.get-up' }),
      ]),
    );
    expect(v.concepts.map((c) => [c.id, c.label])).toEqual([
      ['daily.get-up', 'Get up'],
      ['meal.breakfast', 'Breakfast'],
    ]);
    expect(v.version).toBe('1.0.0');
  });

  it("keeps each locale's label and synonyms, NFC and trimmed, without blanks", () => {
    const v = vocabularyFromConceptList(
      list([
        {
          id: 'daily.get-up',
          labels: {
            'nl-BE': { label: ' Opstaan ', synonyms: ['uit bed komen', ' ', 'Café'] },
            en: { label: 'Get up', synonyms: [] },
          },
        },
      ]),
    );
    expect(v.concepts[0]?.terms).toEqual({
      'nl-BE': { label: 'Opstaan', synonyms: ['uit bed komen', 'Café'] },
      en: { label: 'Get up', synonyms: [] },
    });
  });

  it('gives a digest that changes with the list and not with its order', () => {
    const a = vocabularyFromConceptList(list([concept('a.b', 'A'), concept('c.d', 'C')]));
    const b = vocabularyFromConceptList(list([concept('c.d', 'C'), concept('a.b', 'A')]));
    const c = vocabularyFromConceptList(list([concept('a.b', 'A2'), concept('c.d', 'C')]));
    expect(a.digest).toBe(b.digest);
    expect(a.digest).not.toBe(c.digest);
  });

  it('gives a digest that changes when a local label or synonym changes', () => {
    const withSynonyms = (synonyms: string[], label = 'Opstaan') =>
      vocabularyFromConceptList(
        list([{ id: 'a.b', labels: { 'nl-BE': { label, synonyms }, en: { label: 'A' } } }]),
      ).digest;
    expect(withSynonyms(['uit bed komen'])).not.toBe(withSynonyms(['uit bed']));
    expect(withSynonyms([])).not.toBe(withSynonyms([], 'Recht staan'));
  });

  it('refuses a live concept without an English label, a bad ID or a duplicate', () => {
    expect(() => vocabularyFromConceptList(list([concept('a.b', undefined)]))).toThrow(
      VocabularyError,
    );
    expect(() => vocabularyFromConceptList(list([concept('Bad', 'x')]))).toThrow(VocabularyError);
    expect(() =>
      vocabularyFromConceptList(list([concept('a.b', 'x'), concept('a.b', 'y')])),
    ).toThrow(VocabularyError);
    expect(() => vocabularyFromConceptList({})).toThrow(VocabularyError);
  });

  it('refuses a local synonym list that is not an array of strings', () => {
    const bad = (labels: object) => () =>
      vocabularyFromConceptList(list([{ id: 'a.b', labels: { en: { label: 'A' }, ...labels } }]));
    expect(bad({ 'nl-BE': { label: 'x', synonyms: 'y' } })).toThrow(VocabularyError);
    expect(bad({ 'nl-BE': { label: 'x', synonyms: [1] } })).toThrow(VocabularyError);
    expect(bad({ 'nl-BE': { label: 3 } })).toThrow(VocabularyError);
  });

  it('loads the MVP list with the seven Lukas concepts in it', async () => {
    const ids = (await loadMvpVocabulary()).concepts.map((c) => c.id);
    expect(ids.length).toBeGreaterThan(150);
    for (const id of [
      'daily.get-up',
      'hygiene.toilet',
      'dressing.get-dressed',
      'meal.breakfast',
      'hygiene.brush-teeth',
      'dressing.coat-on',
      'travel.cycle-to-school',
    ]) {
      expect(ids).toContain(id);
    }
  });
});

describe('normaliseTerm', () => {
  it('folds NFC, locale case, inner whitespace and edge punctuation', () => {
    expect(normaliseTerm(' Opstaan, ', 'nl-BE')).toBe('opstaan');
    expect(normaliseTerm('Uit   bed\tkomen.', 'nl-BE')).toBe('uit bed komen');
    expect(normaliseTerm('Café', 'nl-BE')).toBe(normaliseTerm('café', 'nl-BE'));
    expect(normaliseTerm('«Jas aan!»', 'nl-BE')).toBe('jas aan');
  });

  it('keeps inner punctuation and non-Latin letters', () => {
    expect(normaliseTerm("Grand-mère's", 'fr-BE')).toBe("grand-mère's");
    expect(normaliseTerm('Μπάνιο', 'el-GR')).toBe('μπάνιο');
    expect(normaliseTerm('ДУШ', 'bg-BG')).toBe('душ');
  });

  it('folds the Dutch IJ ligature to the letters ij', () => {
    expect(normaliseTerm('\u{132}sje eten', 'nl-BE')).toBe('ijsje eten');
    expect(normaliseTerm('\u{133}sje', 'nl-BE')).toBe(normaliseTerm('IJsje', 'nl-BE'));
  });

  it('does not throw on a locale tag the runtime refuses', () => {
    expect(normaliseTerm('Opstaan', 'not a locale!')).toBe('opstaan');
  });
});

describe('conceptTermIndex', () => {
  it('maps the MVP nl-BE labels and synonyms of close concepts to their own concept', async () => {
    const index = conceptTermIndex(await loadMvpVocabulary(), 'nl-BE');
    expect(index.get('opstaan')).toBe('daily.get-up');
    expect(index.get('uit bed komen')).toBe('daily.get-up');
    expect(index.get('wakker worden')).toBe('daily.wake-up');
    expect(index.get('ontwaken')).toBe('daily.wake-up');
    expect(index.get('plassen')).toBe('hygiene.toilet');
  });

  it('marks a term shared by two concepts as ambiguous (null)', () => {
    const v = vocabularyFromConceptList(
      list([
        { id: 'a.b', labels: { en: { label: 'A' }, 'nl-BE': { label: 'Wassen' } } },
        {
          id: 'c.d',
          labels: { en: { label: 'C' }, 'nl-BE': { label: 'D', synonyms: ['wassen'] } },
        },
      ]),
    );
    const index = conceptTermIndex(v, 'nl-BE');
    expect(index.has('wassen')).toBe(true);
    expect(index.get('wassen')).toBeNull();
    expect(index.get('d')).toBe('c.d');
  });

  it('has no nl-BE term shared by two MVP concepts, so every term can decide', async () => {
    const index = conceptTermIndex(await loadMvpVocabulary(), 'nl-BE');
    expect([...index].filter(([, id]) => id === null).map(([term]) => term)).toEqual([]);
    expect(index.size).toBeGreaterThan(400);
  });

  it('is empty for a locale without terms', async () => {
    expect(conceptTermIndex(await loadMvpVocabulary(), 'sl-SI').size).toBe(0);
  });

  it('builds the index once per vocabulary and locale, not on every parse', async () => {
    const mvp = await loadMvpVocabulary();
    const index = conceptTermIndex(mvp, 'nl-BE');
    expect(conceptTermIndex(mvp, 'nl-BE')).toBe(index);
    expect(conceptTermIndex(mvp, 'fr-BE')).not.toBe(index);
    expect(conceptTermIndex(await loadMvpVocabulary(), 'nl-BE')).not.toBe(index);
  });
});

describe('localisedConceptList', () => {
  it('puts the request locale label and synonyms next to the English meaning', async () => {
    const lines = localisedConceptList(await loadMvpVocabulary(), 'nl-BE').split('\n');
    expect(lines).toContain('daily.get-up = "Get up" | nl-BE: "Opstaan", "uit bed komen"');
    expect(lines).toContain('daily.wake-up = "Wake up" | nl-BE: "Wakker worden", "ontwaken"');
  });

  it('gives the English meaning only for a locale without terms', async () => {
    const lines = localisedConceptList(await loadMvpVocabulary(), 'sl-SI').split('\n');
    expect(lines).toContain('daily.get-up = "Get up"');
  });

  it('quotes the English meaning like the local terms', () => {
    const v = vocabularyFromConceptList(
      list([{ id: 'a.b', labels: { en: { label: 'Say "hi" | wave' } } }]),
    );
    expect(localisedConceptList(v, 'nl-BE')).toBe('a.b = "Say \\"hi\\" | wave"');
  });
});
