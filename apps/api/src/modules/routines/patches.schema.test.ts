import { validateRoutinePatch } from '@picto/schema';
import { describe, expect, it } from 'vitest';
import { parsePatch, patchDigest } from './patches.js';

// S33-6: parsePatch validates with the shared routine-patch schema (@picto/schema). This table
// pins parsePatch's decision for each input (`accept`) and the plain schema's decision where it
// differs (`schema`), so a change in either side shows up here.

const ROUTINE_ID = '0b6f2a7e-3c1d-4f8a-9b2e-5d4c3a2b1f01';

const base = (ops: unknown, extra: Record<string, unknown> = {}) => ({
  schemaVersion: '1.0.0',
  baseRoutineId: ROUTINE_ID,
  ops,
  ...extra,
});
const one = (op: unknown) => base([op]);
const addOp = (step: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  op: 'add',
  afterStepId: 's2',
  step: { id: 's4', ...step },
  ...extra,
});
const add = (step: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  one(addOp(step, extra));
const addStep = { conceptId: 'sport.swimming-lesson', label: 'Zwemles' };
const update = (fields: unknown) => one({ op: 'update', stepId: 's1', fields });
const remove = { op: 'remove', stepId: 's1' };
/** `a`, the character with this code point, `b`: invisible characters stay visible in the source. */
const around = (codePoint: number) => `a${String.fromCodePoint(codePoint)}b`;
const codePoints = (char: string, n: number) => char.repeat(n);
const concept = (length: number) => `a.${'b'.repeat(length - 2)}`;

interface Case {
  name: string;
  raw: unknown;
  /** parsePatch's decision, kept from before S33-6. */
  accept: boolean;
  /** The plain schema's decision, only where it differs from `accept`. */
  schema?: boolean;
}

const cases: Case[] = [
  // Valid patches, every op kind and field.
  {
    name: 'add first, all fields',
    accept: true,
    raw: one({
      op: 'add',
      afterStepId: null,
      step: { id: 's4', ...addStep, time: '17:00', durationMinutes: 30 },
    }),
  },
  { name: 'add after, minimal', accept: true, raw: add(addStep) },
  { name: 'remove', accept: true, raw: one(remove) },
  { name: 'move first', accept: true, raw: one({ op: 'move', stepId: 's2', afterStepId: null }) },
  { name: 'move after', accept: true, raw: one({ op: 'move', stepId: 's2', afterStepId: 's3' }) },
  { name: 'update label', accept: true, raw: update({ label: 'Zwemmen' }) },
  { name: 'update concept', accept: true, raw: update({ conceptId: 'travel.bus' }) },
  { name: 'update time', accept: true, raw: update({ time: '07:30' }) },
  { name: 'update time null', accept: true, raw: update({ time: null }) },
  { name: 'update duration', accept: true, raw: update({ durationMinutes: 15 }) },
  { name: 'update duration null', accept: true, raw: update({ durationMinutes: null }) },
  {
    name: 'update all fields',
    accept: true,
    raw: update({ label: 'x', conceptId: 'a.b', time: null, durationMinutes: null }),
  },
  { name: '20 ops', accept: true, raw: base(Array.from({ length: 20 }, () => remove)) },
  {
    name: 'step IDs s0 and s999',
    accept: true,
    raw: one({ op: 'move', stepId: 's0', afterStepId: 's999' }),
  },
  {
    name: 'times 00:00 and 23:59',
    accept: true,
    raw: base([
      { op: 'update', stepId: 's1', fields: { time: '00:00' } },
      { op: 'update', stepId: 's2', fields: { time: '23:59' } },
    ]),
  },
  {
    name: 'durations 1 and 720',
    accept: true,
    raw: base([
      { op: 'update', stepId: 's1', fields: { durationMinutes: 1 } },
      addOp({ ...addStep, durationMinutes: 720 }),
    ]),
  },
  {
    name: 'Greek and Cyrillic labels',
    accept: true,
    raw: base([
      { op: 'update', stepId: 's1', fields: { label: 'Βούρτσισμα δοντιών' } },
      addOp({ ...addStep, label: 'Миене на зъби' }),
    ]),
  },
  {
    name: 'label of 80 code points (astral)',
    accept: true,
    raw: update({ label: codePoints('\u{1F600}', 80) }),
  },
  { name: 'label with surrounding spaces', accept: true, raw: update({ label: ' Café ' }) },
  { name: 'concept ID of 200 characters', accept: true, raw: update({ conceptId: concept(200) }) },
  {
    name: 'null-prototype objects',
    accept: true,
    raw: Object.assign(Object.create(null), base([Object.assign(Object.create(null), remove)])),
  },

  // Labels: parsePatch trims and normalises to NFC first, and refuses control and format characters.
  {
    name: 'label of 80 after trimming (82 raw)',
    accept: true,
    schema: false,
    raw: update({ label: ` ${'a'.repeat(80)} ` }),
  },
  {
    name: 'label of 80 after NFC (160 raw)',
    accept: true,
    schema: false,
    raw: update({ label: codePoints(`e${String.fromCodePoint(0x301)}`, 80) }),
  },
  {
    name: 'added step label of 80 after trimming',
    accept: true,
    schema: false,
    raw: add({ ...addStep, label: ` ${'a'.repeat(80)} ` }),
  },
  { name: 'label of 81 code points', accept: false, raw: update({ label: 'a'.repeat(81) }) },
  { name: 'empty label', accept: false, raw: update({ label: '' }) },
  { name: 'blank label', accept: false, schema: true, raw: update({ label: '   ' }) },
  { name: 'newline-only label', accept: false, schema: true, raw: update({ label: '\n' }) },
  {
    name: 'label with a control character',
    accept: false,
    schema: true,
    raw: update({ label: 'a\u0007b' }),
  },
  {
    name: 'label with a bidi override',
    accept: false,
    schema: true,
    raw: update({ label: around(0x202e) }),
  },
  {
    name: 'label with a zero-width space',
    accept: false,
    schema: true,
    raw: update({ label: around(0x200b) }),
  },
  {
    name: 'label with a line separator',
    accept: false,
    schema: true,
    raw: update({ label: around(0x2028) }),
  },
  {
    name: 'added step label with a bidi override',
    accept: false,
    schema: true,
    raw: add({ ...addStep, label: around(0x202e) }),
  },
  { name: 'label not a string', accept: false, raw: update({ label: 5 }) },
  { name: 'label null', accept: false, raw: update({ label: null }) },

  // Concept IDs: parsePatch caps them at 200 characters, the schema has no maxLength.
  {
    name: 'concept ID of 201 characters',
    accept: false,
    schema: true,
    raw: update({ conceptId: concept(201) }),
  },
  {
    name: 'added step concept ID of 201 characters',
    accept: false,
    schema: true,
    raw: add({ ...addStep, conceptId: concept(201) }),
  },
  { name: 'concept ID without a dot', accept: false, raw: update({ conceptId: 'zwemmen' }) },
  { name: 'concept ID with capitals', accept: false, raw: update({ conceptId: 'Sport.Zwemmen' }) },
  { name: 'concept ID null', accept: false, raw: update({ conceptId: null }) },

  // Top level.
  { name: 'null', accept: false, raw: null },
  { name: 'an array', accept: false, raw: [] },
  { name: 'a string', accept: false, raw: 'patch' },
  { name: 'a number', accept: false, raw: 42 },
  { name: 'no schemaVersion', accept: false, raw: { baseRoutineId: ROUTINE_ID, ops: [remove] } },
  { name: 'schemaVersion 0.1.0', accept: false, raw: base([remove], { schemaVersion: '0.1.0' }) },
  { name: 'schemaVersion 1.1.0', accept: false, raw: base([remove], { schemaVersion: '1.1.0' }) },
  { name: 'schemaVersion as a number', accept: false, raw: base([remove], { schemaVersion: 1 }) },
  { name: 'no baseRoutineId', accept: false, raw: { schemaVersion: '1.0.0', ops: [remove] } },
  {
    name: 'upper-case baseRoutineId',
    accept: false,
    raw: base([remove], { baseRoutineId: ROUTINE_ID.toUpperCase() }),
  },
  {
    name: 'baseRoutineId not a UUID',
    accept: false,
    raw: base([remove], { baseRoutineId: 'routine-1' }),
  },
  { name: 'baseRoutineId as a number', accept: false, raw: base([remove], { baseRoutineId: 1 }) },
  { name: 'no ops', accept: false, raw: { schemaVersion: '1.0.0', baseRoutineId: ROUTINE_ID } },
  { name: 'ops not an array', accept: false, raw: base({ 0: remove }) },
  { name: 'empty ops', accept: false, raw: base([]) },
  { name: '21 ops', accept: false, raw: base(Array.from({ length: 21 }, () => remove)) },
  { name: 'an extra top-level key', accept: false, raw: base([remove], { extra: true }) },

  // Ops.
  { name: 'unknown op', accept: false, raw: one({ op: 'replace', stepId: 's1' }) },
  { name: 'op missing', accept: false, raw: one({ stepId: 's1' }) },
  { name: 'op null', accept: false, raw: one(null) },
  { name: 'op a string', accept: false, raw: one('s1') },
  { name: 'op an array', accept: false, raw: one([]) },
  {
    name: 'one bad op among good ones',
    accept: false,
    raw: base([remove, { op: 'remove' }, remove]),
  },
  {
    name: 'add without afterStepId',
    accept: false,
    raw: one({ op: 'add', step: { id: 's4', ...addStep } }),
  },
  {
    name: 'add with a bad afterStepId',
    accept: false,
    raw: one({ op: 'add', afterStepId: 'x1', step: { id: 's4', ...addStep } }),
  },
  {
    name: 'add with a numeric afterStepId',
    accept: false,
    raw: one({ op: 'add', afterStepId: 2, step: { id: 's4', ...addStep } }),
  },
  { name: 'add without a step', accept: false, raw: one({ op: 'add', afterStepId: 's2' }) },
  {
    name: 'add with a step that is not an object',
    accept: false,
    raw: one({ op: 'add', afterStepId: 's2', step: 's4' }),
  },
  { name: 'add with an extra key', accept: false, raw: add(addStep, { note: 'x' }) },
  {
    name: 'added step with conceptFromHint',
    accept: false,
    raw: add({ ...addStep, conceptFromHint: true }),
  },
  {
    name: 'added step without id',
    accept: false,
    raw: one({ op: 'add', afterStepId: 's2', step: addStep }),
  },
  { name: 'added step without concept', accept: false, raw: add({ label: 'Zwemles' }) },
  {
    name: 'added step without label',
    accept: false,
    raw: add({ conceptId: 'sport.swimming-lesson' }),
  },
  {
    name: 'added step with a symbol',
    accept: false,
    raw: add({ ...addStep, symbol: { kind: 'unresolved' } }),
  },
  { name: 'added step with notes', accept: false, raw: add({ ...addStep, notes: 'x' }) },
  {
    name: 'added step ID s1000',
    accept: false,
    raw: one({ op: 'add', afterStepId: null, step: { ...addStep, id: 's1000' } }),
  },
  {
    name: 'added step ID S4',
    accept: false,
    raw: one({ op: 'add', afterStepId: null, step: { ...addStep, id: 'S4' } }),
  },
  { name: 'added step time 24:00', accept: false, raw: add({ ...addStep, time: '24:00' }) },
  { name: 'added step time 7:00', accept: false, raw: add({ ...addStep, time: '7:00' }) },
  { name: 'added step time null', accept: false, raw: add({ ...addStep, time: null }) },
  { name: 'added step duration 0', accept: false, raw: add({ ...addStep, durationMinutes: 0 }) },
  {
    name: 'added step duration 721',
    accept: false,
    raw: add({ ...addStep, durationMinutes: 721 }),
  },
  {
    name: 'added step duration 1.5',
    accept: false,
    raw: add({ ...addStep, durationMinutes: 1.5 }),
  },
  {
    name: 'added step duration as a string',
    accept: false,
    raw: add({ ...addStep, durationMinutes: '5' }),
  },
  {
    name: 'added step duration null',
    accept: false,
    raw: add({ ...addStep, durationMinutes: null }),
  },
  { name: 'remove without stepId', accept: false, raw: one({ op: 'remove' }) },
  {
    name: 'remove with afterStepId',
    accept: false,
    raw: one({ op: 'remove', stepId: 's1', afterStepId: null }),
  },
  { name: 'remove step ID s', accept: false, raw: one({ op: 'remove', stepId: 's' }) },
  {
    name: 'remove step ID with a trailing newline',
    accept: false,
    raw: one({ op: 'remove', stepId: 's1\n' }),
  },
  { name: 'move without afterStepId', accept: false, raw: one({ op: 'move', stepId: 's1' }) },
  {
    name: 'move with an extra key',
    accept: false,
    raw: one({ op: 'move', stepId: 's1', afterStepId: null, step: {} }),
  },
  { name: 'move without stepId', accept: false, raw: one({ op: 'move', afterStepId: null }) },
  { name: 'update without fields', accept: false, raw: one({ op: 'update', stepId: 's1' }) },
  {
    name: 'update without stepId',
    accept: false,
    raw: one({ op: 'update', fields: { label: 'x' } }),
  },
  {
    name: 'update with an extra key',
    accept: false,
    raw: one({ op: 'update', stepId: 's1', fields: { label: 'x' }, step: {} }),
  },
  { name: 'update with empty fields', accept: false, raw: update({}) },
  { name: 'update with fields as an array', accept: false, raw: update([]) },
  { name: 'update with fields null', accept: false, raw: update(null) },
  { name: 'update notes', accept: false, raw: update({ notes: 'x' }) },
  { name: 'update symbol', accept: false, raw: update({ symbol: { kind: 'unresolved' } }) },
  { name: 'update time 25:00', accept: false, raw: update({ time: '25:00' }) },
  { name: 'update time as a number', accept: false, raw: update({ time: 730 }) },
  { name: 'update duration 0', accept: false, raw: update({ durationMinutes: 0 }) },
  { name: 'update duration NaN', accept: false, raw: update({ durationMinutes: Number.NaN }) },
  {
    name: 'update duration Infinity',
    accept: false,
    raw: update({ durationMinutes: Number.POSITIVE_INFINITY }),
  },
  { name: 'update duration as a string', accept: false, raw: update({ durationMinutes: '15' }) },

  // Values set to undefined (not JSON, but callers can pass them): the schema skips them.
  {
    name: 'update field set to undefined',
    accept: false,
    schema: true,
    raw: update({ label: 'x', time: undefined }),
  },
  {
    name: 'added step time set to undefined',
    accept: true,
    raw: add({ ...addStep, time: undefined, durationMinutes: undefined }),
  },
  {
    name: 'remove with afterStepId set to undefined',
    accept: false,
    raw: one({ op: 'remove', stepId: 's1', afterStepId: undefined }),
  },
];

describe('parsePatch and routine-patch.schema.json', () => {
  it.each(cases)('parsePatch keeps its decision: $name', ({ raw, accept }) => {
    expect(parsePatch(raw) !== undefined).toBe(accept);
  });

  it.each(cases)('the plain schema decides as recorded: $name', ({ raw, accept, schema }) => {
    expect(validateRoutinePatch(raw).ok).toBe(schema ?? accept);
  });

  it('does not change its input', () => {
    const raw = update({ label: ' Café ' });
    const before = JSON.stringify(raw);
    parsePatch(raw);
    expect(JSON.stringify(raw)).toBe(before);
  });

  it('keeps the digest of a known patch', () => {
    // Digests of proposals made before S33-6 must still match at apply.
    const parsed = parsePatch({
      ops: [
        {
          fields: { durationMinutes: null, time: '07:30', conceptId: 'travel.bus', label: ' Bus ' },
          stepId: 's1',
          op: 'update',
        },
        {
          step: {
            durationMinutes: 30,
            time: '17:00',
            label: 'Zwemles',
            conceptId: 'sport.swimming-lesson',
            id: 's4',
          },
          afterStepId: 's2',
          op: 'add',
        },
        { afterStepId: null, stepId: 's3', op: 'move' },
        { stepId: 's2', op: 'remove' },
      ],
      baseRoutineId: ROUTINE_ID,
      schemaVersion: '1.0.0',
    });
    if (!parsed) throw new Error('not parsed');
    expect(patchDigest(parsed)).toBe(
      'b345c2935bde491b9120b8ca8d8e4c2b4a43640164bf03c5dfddc427168dce01',
    );
  });
});
