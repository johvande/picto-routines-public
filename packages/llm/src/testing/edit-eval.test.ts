import { describe, expect, it } from 'vitest';
import { readEditCases, scoreCase, summarise, type EditCase } from './edit-eval.js';
import { loadMvpVocabulary } from './vocabulary.js';

const CASE: EditCase = {
  id: 't-1',
  category: 'move',
  phrasing: 'voor',
  routine: {
    title: 'T',
    steps: [
      { id: 's1', label: 'Opstaan', conceptId: 'daily.get-up' },
      { id: 's2', label: 'Ontbijten', conceptId: 'meal.breakfast' },
      { id: 's3', label: 'Tanden poetsen', conceptId: 'hygiene.brush-teeth' },
    ],
  },
  instruction: 'Zet tanden poetsen voor ontbijten.',
  named: ['s3', 's2'],
  expected: ['s1', 's3', 's2'],
};

describe('edit eval scoring', () => {
  it('scores a right move, a wrong move, a relabel and an invalid answer', () => {
    const right = scoreCase(CASE, [{ op: 'move', stepId: 's3', afterStepId: 's1' }]);
    expect(right).toMatchObject({ valid: true, outcome: true, exact: true, untouched: true });
    const wrong = scoreCase(CASE, [{ op: 'move', stepId: 's3', afterStepId: 's2' }]);
    expect(wrong).toMatchObject({ valid: true, outcome: false, untouched: true });
    const relabel = scoreCase(CASE, [
      { op: 'move', stepId: 's3', afterStepId: 's1' },
      { op: 'update', stepId: 's1', fields: { label: 'Wakker worden' } },
    ]);
    expect(relabel).toMatchObject({ outcome: false, untouched: false });
    expect(scoreCase(CASE, undefined)).toMatchObject({ valid: false, outcome: false });
    const rows = summarise([right, wrong]);
    expect(rows.find((r) => r.group === 'move')).toMatchObject({ cases: 2, outcome: 0.5 });
  });

  it.each(['cases', 'holdout'])(
    'has nl-BE %s whose routines use known steps and concepts',
    async (set) => {
      const cases = await readEditCases('nl-BE', set);
      const concepts = new Set((await loadMvpVocabulary()).concepts.map((c) => c.id));
      expect(cases.length).toBeGreaterThanOrEqual(set === 'cases' ? 20 : 10);
      expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
      for (const c of cases) {
        const ids = new Set(c.routine.steps.map((s) => s.id));
        for (const s of c.routine.steps) expect(concepts).toContain(s.conceptId);
        for (const n of c.named) expect(ids).toContain(n);
        for (const e of c.expected) {
          if (typeof e === 'string') expect(ids).toContain(e);
          else if ('new' in e) expect(concepts).toContain(e.new);
          else {
            expect(ids).toContain(e.id);
            if (e.conceptId) expect(concepts).toContain(e.conceptId);
          }
        }
      }
    },
  );
});
