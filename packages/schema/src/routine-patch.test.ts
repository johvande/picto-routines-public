import { describe, expect, it } from 'vitest';
import { ROUTINE_PATCH_SCHEMA_VERSION, routinePatchSchema } from './schemas.js';
import { validateRoutinePatch } from './validate.js';

// S-30: the edit patch (LLM-08) leaves 0.x. The model never outputs a symbol (LLM-01), so
// an added step carries concept, label and time only; retrieval fills its picture.
const base = {
  schemaVersion: '1.0.0',
  baseRoutineId: '0b6f2a7e-3c1d-4f8a-9b2e-5d4c3a2b1f01',
};

describe('routine-patch 1.0.0', () => {
  it('is version 1.0.0 with a matching $id', () => {
    expect(ROUTINE_PATCH_SCHEMA_VERSION).toBe('1.0.0');
    expect(routinePatchSchema.$id).toContain('/routine-patch/1.0.0/');
  });

  it('accepts an add at the start and a move to the start', () => {
    const result = validateRoutinePatch({
      ...base,
      ops: [
        {
          op: 'add',
          afterStepId: null,
          step: { id: 's9', conceptId: 'sport.swimming-lesson', label: 'Zwemles', time: '16:00' },
        },
        { op: 'move', stepId: 's2', afterStepId: null },
      ],
    });
    expect(result.ok).toBe(true);
  });

  it('refuses an added step with a symbol', () => {
    const result = validateRoutinePatch({
      ...base,
      ops: [
        {
          op: 'add',
          afterStepId: 's1',
          step: {
            id: 's9',
            conceptId: 'sport.swimming-lesson',
            label: 'Zwemles',
            symbol: { kind: 'unresolved' },
          },
        },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it('needs afterStepId on an add', () => {
    const result = validateRoutinePatch({
      ...base,
      ops: [{ op: 'add', step: { id: 's9', conceptId: 'sport.swimming-lesson', label: 'Zwem' } }],
    });
    expect(result.ok).toBe(false);
  });

  it('clears a time or duration with null', () => {
    const result = validateRoutinePatch({
      ...base,
      ops: [{ op: 'update', stepId: 's3', fields: { time: null, durationMinutes: null } }],
    });
    expect(result.ok).toBe(true);
  });

  it('refuses an update that sets a symbol or notes', () => {
    for (const fields of [{ symbol: { kind: 'unresolved' } }, { notes: 'x' }]) {
      expect(
        validateRoutinePatch({ ...base, ops: [{ op: 'update', stepId: 's3', fields }] }).ok,
      ).toBe(false);
    }
  });

  it('refuses the 0.1.0 version', () => {
    const result = validateRoutinePatch({
      ...base,
      schemaVersion: '0.1.0',
      ops: [{ op: 'remove', stepId: 's1' }],
    });
    expect(result.ok).toBe(false);
  });
});
