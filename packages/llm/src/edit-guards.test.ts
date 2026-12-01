import { describe, expect, it } from 'vitest';
import { dropUnaskedTimes, mentionsTime } from './edit-guards.js';

// edit-patch@1.1.0 eval, 2 Nov 2026: on a move the dev model often also sets a time nobody
// asked for ("Zet huiswerk als eerste" gave only `time: 16:00`). A time changes only when
// the instruction says one.

describe('mentionsTime', () => {
  it('finds Dutch and English times', () => {
    for (const text of [
      'Opstaan om zeven uur.',
      'Vieruurtje om half vijf.',
      'Kwart voor acht ontbijten',
      'Haal de tijd bij het vieruurtje weg.',
      'Judo om 17u30',
      'zwemmen om vijf',
      '17u30',
      '8u15',
      'op 17u30',
      'zet zwemmen op 17u30',
      'Judo op 17h30',
      'Vieruurtje om 16.30',
      'Vieruurtje om 16:30',
      'Opstaan een kwartier later',
      'Zwemmen rond vijf',
      'Zwemmen rond vieren',
      'Ontbijten tegen vijven',
      'Zwemmen rond elven',
      'Ontbijten tegen elven',
      'Buiten spelen vanaf elven',
      'Ontbijten tegen acht',
      'Buiten spelen vanaf drie',
      'Zwemmen rond 17',
      'Judo vanaf 8',
      'Get up at seven',
      'Dinner at 6 pm',
    ]) {
      const locale = text.startsWith('Get') || text.startsWith('Dinner') ? 'en-IE' : 'nl-BE';
      expect({ text, hit: mentionsTime(text, locale) }).toEqual({ text, hit: true });
    }
  });

  it('finds none in move, add or rename instructions', () => {
    for (const text of [
      'Zet huiswerk als eerste.',
      'Zet ontbijten op plaats 2.',
      'Tanden poetsen een stap omhoog.',
      'Zet tanden poetsen een stap omhoog.',
      'Huiswerk naar plaats 3.',
      'Zet ontbijten om een plaats omhoog.',
      'Voeg schoenen aandoen toe voor jas aandoen.',
      'Noem ontbijten "Boterham eten".',
    ]) {
      expect({ text, hit: mentionsTime(text, 'nl-BE') }).toEqual({ text, hit: false });
    }
  });
});

describe('dropUnaskedTimes', () => {
  const move = { op: 'move', stepId: 's3', afterStepId: null } as const;

  it('drops a time the instruction did not ask for, and an update left empty', () => {
    expect(
      dropUnaskedTimes('nl-BE', 'Zet huiswerk als eerste.', [
        { op: 'update', stepId: 's3', fields: { time: '16:00' } },
        { op: 'update', stepId: 's2', fields: { label: 'Fruit', time: null } },
        {
          op: 'add',
          afterStepId: 's1',
          step: { id: 's9', conceptId: 'a.b', label: 'X', time: '07:30' },
        },
        move,
      ]),
    ).toEqual([
      { op: 'update', stepId: 's2', fields: { label: 'Fruit' } },
      { op: 'add', afterStepId: 's1', step: { id: 's9', conceptId: 'a.b', label: 'X' } },
      move,
    ]);
  });

  it('keeps times when the instruction says one, and in locales it has no words for', () => {
    const ops = [{ op: 'update', stepId: 's1', fields: { time: '07:00' } }] as const;
    expect(dropUnaskedTimes('nl-BE', 'Opstaan om zeven uur.', [...ops])).toEqual(ops);
    expect(dropUnaskedTimes('el-GR', 'Ξύπνημα', [...ops])).toEqual(ops);
  });
});
