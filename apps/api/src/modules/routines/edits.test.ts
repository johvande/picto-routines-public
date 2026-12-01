// Edit operations on a stored routine document (S-23). Pure functions: the routes run them
// on the latest version and store the result as the next one.
import { describe, expect, it } from 'vitest';
import {
  EditRefusedError,
  MAX_STEPS,
  applyEdit,
  parseEdit,
  type RoutineEdit,
  type StoredRoutine,
} from './edits.js';

const set = (symbolId: string) => ({
  kind: 'set' as const,
  setId: 'test-set',
  setVersion: '1.0.0',
  symbolId,
});

const routine = (): StoredRoutine => ({
  schemaVersion: '1.0.0',
  id: '0b6a7c1e-1d2f-4a3b-8c4d-5e6f7a8b9c0d',
  childId: '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d',
  title: 'Ochtend',
  locale: 'nl-BE',
  steps: [
    {
      id: 's1',
      conceptId: 'daily.get-up',
      label: 'Opstaan',
      time: '07:00',
      symbol: set('get-up'),
      match: { method: 'hybrid-retrieval', confidence: 0.9 },
    },
    {
      id: 's2',
      conceptId: 'hygiene.brush-teeth',
      label: 'Tanden poetsen',
      symbol: set('brush-teeth'),
    },
    {
      id: 's3',
      conceptId: 'daily.wait',
      label: 'Piano oefenen',
      symbol: { kind: 'unresolved' },
      match: {
        method: 'hybrid-retrieval',
        confidence: 0.4,
        candidates: [
          { conceptId: 'daily.wait', symbol: set('wait'), score: 0.4 },
          { conceptId: 'daily.rest', symbol: set('rest'), score: 0.3 },
          { conceptId: 'play.free-play', symbol: set('play'), score: 0.2 },
        ],
      },
    },
  ],
  layout: { template: 'vertical-strip', paper: { size: 'A4', orientation: 'portrait' } },
  createdAt: '2026-11-01T07:00:00.000Z',
});

const NOW = new Date('2026-11-01T08:00:00.000Z');
const ids = (doc: StoredRoutine) => doc.steps.map((s) => s.id);
const step = (doc: StoredRoutine, id: string) => doc.steps.find((s) => s.id === id);

describe('parseEdit', () => {
  it('reads every operation', () => {
    const ops: RoutineEdit[] = [
      { op: 'rename', stepId: 's1', label: 'Uit bed' },
      { op: 'move', stepId: 's1', toIndex: 2 },
      { op: 'remove', stepId: 's2' },
      {
        op: 'add',
        index: 1,
        conceptId: 'daily.rest',
        symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
        label: 'Rusten',
      },
      {
        op: 'swap',
        stepId: 's3',
        conceptId: 'daily.rest',
        symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
      },
      { op: 'set-time', stepId: 's2', time: '07:15' },
      { op: 'set-time', stepId: 's2', time: null },
      { op: 'set-done-box', stepId: 's2', value: true },
      { op: 'set-location-copy', stepId: 's2', value: false },
      { op: 'set-title', title: 'Ochtend (vakantie)' },
    ];
    for (const op of ops) expect(parseEdit(op)).toEqual(op);
  });

  it('normalises a label to NFC and trims it', () => {
    expect(parseEdit({ op: 'rename', stepId: 's1', label: '  Café  ' })).toEqual({
      op: 'rename',
      stepId: 's1',
      label: 'Café',
    });
  });

  it('accepts Greek and Cyrillic labels', () => {
    expect(parseEdit({ op: 'rename', stepId: 's1', label: 'Ξύπνημα' })).toBeDefined();
    expect(parseEdit({ op: 'rename', stepId: 's1', label: 'Ставане' })).toBeDefined();
  });

  it.each([
    ['an empty label', { op: 'rename', stepId: 's1', label: '   ' }],
    ['a label over 80 code points', { op: 'rename', stepId: 's1', label: 'x'.repeat(81) }],
    ['a bidi override', { op: 'rename', stepId: 's1', label: `a${String.fromCodePoint(0x202e)}b` }],
    ['a line break', { op: 'rename', stepId: 's1', label: 'a\nb' }],
    ['an extra field', { op: 'rename', stepId: 's1', label: 'a', diagnosis: 'x' }],
    ['an unknown op', { op: 'retitle', stepId: 's1' }],
    ['a bad step ID', { op: 'remove', stepId: 'step-1' }],
    ['a bad time', { op: 'set-time', stepId: 's1', time: '24:00' }],
    ['a non-boolean toggle', { op: 'set-done-box', stepId: 's1', value: 'yes' }],
    ['a negative index', { op: 'move', stepId: 's1', toIndex: -1 }],
    ['a fractional index', { op: 'move', stepId: 's1', toIndex: 1.5 }],
    [
      'a bad concept ID',
      {
        op: 'swap',
        stepId: 's1',
        conceptId: 'Rest',
        symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
      },
    ],
    [
      'a symbol with a path',
      {
        op: 'swap',
        stepId: 's1',
        conceptId: 'daily.rest',
        symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: '../x' },
      },
    ],
    ['not an object', 'rename'],
  ])('refuses %s', (_name, body) => {
    expect(parseEdit(body)).toBeUndefined();
  });
});

describe('applyEdit', () => {
  it('renames a step and leaves the others untouched', () => {
    const before = routine();
    const after = applyEdit(before, { op: 'rename', stepId: 's2', label: 'Tandjes' }, NOW);
    expect(step(after, 's2')?.label).toBe('Tandjes');
    expect(step(after, 's1')).toEqual(before.steps[0]);
    expect(step(after, 's3')).toEqual(before.steps[2]);
    expect(after.updatedAt).toBe(NOW.toISOString());
    expect(after.createdAt).toBe(before.createdAt);
  });

  it('does not change the document it was given', () => {
    const before = routine();
    const copy = structuredClone(before);
    applyEdit(before, { op: 'remove', stepId: 's1' }, NOW);
    expect(before).toEqual(copy);
  });

  it('moves a step to a new position', () => {
    expect(ids(applyEdit(routine(), { op: 'move', stepId: 's1', toIndex: 2 }, NOW))).toEqual([
      's2',
      's3',
      's1',
    ]);
    expect(ids(applyEdit(routine(), { op: 'move', stepId: 's3', toIndex: 0 }, NOW))).toEqual([
      's3',
      's1',
      's2',
    ]);
  });

  it('refuses a move past the end with invalid-index, not step-not-found', () => {
    expect(() => applyEdit(routine(), { op: 'move', stepId: 's1', toIndex: 3 }, NOW)).toThrow(
      expect.objectContaining({ code: 'invalid-index' }),
    );
  });

  it('removes a step', () => {
    expect(ids(applyEdit(routine(), { op: 'remove', stepId: 's2' }, NOW))).toEqual(['s1', 's3']);
  });

  it('refuses to remove the last step', () => {
    let doc = applyEdit(routine(), { op: 'remove', stepId: 's1' }, NOW);
    doc = applyEdit(doc, { op: 'remove', stepId: 's2' }, NOW);
    expect(() => applyEdit(doc, { op: 'remove', stepId: 's3' }, NOW)).toThrow(
      expect.objectContaining({ code: 'last-step' }),
    );
  });

  it('adds a step with the next free ID, the parent pick and the label', () => {
    const after = applyEdit(
      routine(),
      {
        op: 'add',
        index: 1,
        conceptId: 'daily.rest',
        symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
        label: 'Rusten',
      },
      NOW,
    );
    expect(ids(after)).toEqual(['s1', 's4', 's2', 's3']);
    expect(step(after, 's4')).toEqual({
      id: 's4',
      conceptId: 'daily.rest',
      label: 'Rusten',
      symbol: set('rest'),
      match: { method: 'parent-pick', confidence: 1 },
    });
  });

  it('adds at the end when the index is the length', () => {
    const after = applyEdit(
      routine(),
      {
        op: 'add',
        index: 3,
        conceptId: 'daily.rest',
        symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
        label: 'Rusten',
      },
      NOW,
    );
    expect(ids(after)).toEqual(['s1', 's2', 's3', 's4']);
  });

  it('refuses an add past the end with invalid-index, not step-not-found', () => {
    expect(() =>
      applyEdit(
        routine(),
        {
          op: 'add',
          index: 4,
          conceptId: 'daily.rest',
          symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
          label: 'Rusten',
        },
        NOW,
      ),
    ).toThrow(expect.objectContaining({ code: 'invalid-index' }));
  });

  it(`refuses a step beyond ${MAX_STEPS}`, () => {
    const doc = routine();
    doc.steps = Array.from({ length: MAX_STEPS }, (_, i) => ({
      ...doc.steps[1]!,
      id: `s${i + 1}`,
    }));
    expect(() =>
      applyEdit(
        doc,
        {
          op: 'add',
          index: 0,
          conceptId: 'daily.rest',
          symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
          label: 'Rusten',
        },
        NOW,
      ),
    ).toThrow(expect.objectContaining({ code: 'too-many-steps' }));
  });

  it('swaps a symbol: the step keeps its concept, gets the symbol and a parent-pick match', () => {
    const after = applyEdit(
      routine(),
      {
        op: 'swap',
        stepId: 's3',
        conceptId: 'daily.rest',
        symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
      },
      NOW,
    );
    expect(step(after, 's3')).toEqual({
      id: 's3',
      conceptId: 'daily.wait',
      label: 'Piano oefenen',
      symbol: set('rest'),
      match: { method: 'parent-pick', confidence: 1 },
    });
  });

  // ADR-0084 (S23-9): "Tanden poetsen" with the picture of hand washing stays brush-teeth.
  it('keeps the concept and label on a swap to a picture of another concept', () => {
    const after = applyEdit(
      routine(),
      {
        op: 'swap',
        stepId: 's2',
        conceptId: 'hygiene.wash-hands',
        symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'wash-hands' },
      },
      NOW,
    );
    expect(step(after, 's2')).toMatchObject({
      conceptId: 'hygiene.brush-teeth',
      label: 'Tanden poetsen',
      symbol: set('wash-hands'),
    });
  });

  it('sets and clears a time', () => {
    const timed = applyEdit(routine(), { op: 'set-time', stepId: 's2', time: '07:15' }, NOW);
    expect(step(timed, 's2')?.time).toBe('07:15');
    const cleared = applyEdit(timed, { op: 'set-time', stepId: 's2', time: null }, NOW);
    expect(step(cleared, 's2')).not.toHaveProperty('time');
  });

  it('sets the done box and the location copy per step', () => {
    let doc = applyEdit(routine(), { op: 'set-done-box', stepId: 's1', value: true }, NOW);
    doc = applyEdit(doc, { op: 'set-location-copy', stepId: 's1', value: true }, NOW);
    expect(step(doc, 's1')).toMatchObject({ doneBox: true, locationCopy: true });
    doc = applyEdit(doc, { op: 'set-location-copy', stepId: 's1', value: false }, NOW);
    expect(step(doc, 's1')?.locationCopy).toBe(false);
  });

  it('refuses an unknown step', () => {
    expect(() => applyEdit(routine(), { op: 'remove', stepId: 's9' }, NOW)).toThrow(
      expect.objectContaining({ code: 'step-not-found' }),
    );
  });
});

describe('set-title (issue #70)', () => {
  it('reads exactly { op, title }, NFC and trimmed, like a snapshot name', () => {
    expect(parseEdit({ op: 'set-title', title: '  vakántie ' })).toEqual({
      op: 'set-title',
      title: 'vakántie',
    });
    expect(parseEdit({ op: 'set-title', title: 'Ξύπνημα' })).toBeDefined();
    expect(parseEdit({ op: 'set-title', title: 'Ставане' })).toBeDefined();
    expect(parseEdit({ op: 'set-title', title: 'é'.repeat(80) })).toEqual({
      op: 'set-title',
      title: 'é'.repeat(80),
    });
  });

  it('accepts a bidi override (shown in <bdi>, same as a snapshot name)', () => {
    const title = `Ochtend${String.fromCodePoint(0x202e)}vakantie`;
    expect(parseEdit({ op: 'set-title', title })).toEqual({ op: 'set-title', title });
  });

  it.each([
    ['an empty title', { op: 'set-title', title: '   ' }],
    ['a title over 80 code points', { op: 'set-title', title: 'é'.repeat(81) }],
    ['a control character', { op: 'set-title', title: 'a\u0007b' }],
    ['a line break', { op: 'set-title', title: 'a\nb' }],
    ['a missing title', { op: 'set-title' }],
    ['an extra field', { op: 'set-title', title: 'Ochtend', stepId: 's1' }],
    ['a non-string title', { op: 'set-title', title: 42 }],
  ])('refuses %s', (_name, body) => {
    expect(parseEdit(body)).toBeUndefined();
  });

  it('replaces the title and leaves steps and layout untouched', () => {
    const before = routine();
    const after = applyEdit(before, { op: 'set-title', title: 'Ochtend (vakantie)' }, NOW);
    expect(after.title).toBe('Ochtend (vakantie)');
    expect(after.steps).toEqual(before.steps);
    expect(after.layout).toEqual(before.layout);
    expect(after.createdAt).toBe(before.createdAt);
    expect(after.updatedAt).toBe(NOW.toISOString());
    expect(before.title).toBe('Ochtend');
  });
});

describe('set-layout (S-24)', () => {
  const A4_STRIP = {
    template: 'vertical-strip',
    paper: { size: 'A4', orientation: 'portrait' },
  };
  const layout = (over: Record<string, unknown> = {}) => ({
    template: 'cut-out-cards',
    paper: { size: 'Letter', orientation: 'landscape' },
    options: { cutLines: false, colourMode: 'bw', cardsPerPage: 6 },
    ...over,
  });
  const edit = (l: unknown) => parseEdit({ op: 'set-layout', layout: l });

  it('reads a preset paper, a custom paper and every option', () => {
    expect(edit(layout())).toEqual({ op: 'set-layout', layout: layout() });
    const custom = layout({
      template: 'now-next',
      paper: { size: 'custom', widthMm: 100, heightMm: 150.5 },
      options: {
        doneBox: true,
        doneArea: true,
        howToPage: true,
        cutLines: true,
        showTimes: false,
        showLabels: false,
        printNotes: false,
        colourMode: 'colour',
      },
    });
    expect(edit(custom)).toEqual({ op: 'set-layout', layout: custom });
    const turned = layout({
      paper: { size: 'custom', widthMm: 50, heightMm: 1000, orientation: 'portrait' },
      options: {},
    });
    expect(edit(turned)).toEqual({ op: 'set-layout', layout: turned });
  });

  it.each([
    ['an unknown template', layout({ template: 'poster' })],
    ['a missing template', { paper: layout().paper, options: {} }],
    ['missing options', { template: 'now-next', paper: layout().paper }],
    ['an extra layout key', layout({ direction: 'rtl' })],
    ['an unknown option', layout({ options: { glitter: true } })],
    ['a string option', layout({ options: { cutLines: 'yes' } })],
    ['an unknown colour mode', layout({ options: { colourMode: 'sepia' } })],
    ['0 cards per page', layout({ options: { cardsPerPage: 0 } })],
    ['25 cards per page', layout({ options: { cardsPerPage: 25 } })],
    ['1.5 cards per page', layout({ options: { cardsPerPage: 1.5 } })],
    ['an unknown preset', layout({ paper: { size: 'A3', orientation: 'portrait' } })],
    ['a preset without orientation', layout({ paper: { size: 'A4' } })],
    [
      'a preset with a width',
      layout({ paper: { size: 'A4', orientation: 'portrait', widthMm: 1 } }),
    ],
    ['custom 49 mm', layout({ paper: { size: 'custom', widthMm: 49, heightMm: 100 } })],
    ['custom 1001 mm', layout({ paper: { size: 'custom', widthMm: 100, heightMm: 1001 } })],
    ['custom NaN', layout({ paper: { size: 'custom', widthMm: Number.NaN, heightMm: 100 } })],
    ['custom string', layout({ paper: { size: 'custom', widthMm: '100', heightMm: 100 } })],
    ['custom without height', layout({ paper: { size: 'custom', widthMm: 100 } })],
    [
      'custom bad orientation',
      layout({ paper: { size: 'custom', widthMm: 100, heightMm: 100, orientation: 'up' } }),
    ],
    ['no layout', undefined],
  ])('refuses %s', (_name, l) => {
    expect(edit(l)).toBeUndefined();
  });

  it('refuses extra keys next to the layout', () => {
    expect(parseEdit({ op: 'set-layout', layout: layout(), stepId: 's1' })).toBeUndefined();
  });

  it('replaces template, paper and options, keeps direction and steps', () => {
    const before = { ...routine(), layout: { ...A4_STRIP, direction: 'ltr' } };
    const next = applyEdit(before, { op: 'set-layout', layout: layout() } as RoutineEdit, NOW);
    expect(next.layout).toEqual({ ...layout(), direction: 'ltr' });
    expect(next.steps).toEqual(before.steps);
    expect(next.updatedAt).toBe(NOW.toISOString());
  });

  it('keeps the pinned template version for the same template and drops it for another', () => {
    const pinned = {
      ...routine(),
      layout: { ...A4_STRIP, templateVersion: '1.0.0' },
    };
    const same = applyEdit(
      pinned,
      { op: 'set-layout', layout: layout({ template: 'vertical-strip' }) } as RoutineEdit,
      NOW,
    );
    expect(same.layout).toMatchObject({ template: 'vertical-strip', templateVersion: '1.0.0' });
    const other = applyEdit(pinned, { op: 'set-layout', layout: layout() } as RoutineEdit, NOW);
    expect(other.layout).not.toHaveProperty('templateVersion');
  });
});

describe('set-photo (S-26)', () => {
  const photoId = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';

  it('parses exactly { op, stepId, photoId } with a UUID', () => {
    expect(parseEdit({ op: 'set-photo', stepId: 's2', photoId })).toEqual({
      op: 'set-photo',
      stepId: 's2',
      photoId,
    });
    expect(parseEdit({ op: 'set-photo', stepId: 's2', photoId: 'photos/x' })).toBeUndefined();
    expect(parseEdit({ op: 'set-photo', stepId: 's2' })).toBeUndefined();
    expect(parseEdit({ op: 'set-photo', stepId: 's2', photoId, name: 'bike.jpg' })).toBeUndefined();
  });

  it('puts the photo on the step and keeps its label, concept and time', () => {
    const before = routine();
    const after = applyEdit(before, { op: 'set-photo', stepId: 's1', photoId }, NOW);
    expect(after.steps[0]).toEqual({
      id: 's1',
      conceptId: 'daily.get-up',
      label: 'Opstaan',
      time: '07:00',
      symbol: { kind: 'photo', photoId },
      match: { method: 'parent-photo', confidence: 1 },
    });
    expect(after.steps[1]).toEqual(before.steps[1]);
    expect(before.steps[0]?.symbol).toEqual(set('get-up'));
    expect(after.updatedAt).toBe(NOW.toISOString());
  });

  it('resolves an unresolved step and drops its candidates', () => {
    const after = applyEdit(routine(), { op: 'set-photo', stepId: 's3', photoId }, NOW);
    expect(after.steps[2]?.match).toEqual({ method: 'parent-photo', confidence: 1 });
  });

  it('refuses an unknown step', () => {
    expect(() => applyEdit(routine(), { op: 'set-photo', stepId: 's9', photoId }, NOW)).toThrow(
      EditRefusedError,
    );
  });
});
