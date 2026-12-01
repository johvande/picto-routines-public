import { describe, expect, it } from 'vitest';
import { alternativesFor } from './alternatives';
import type { DraftStep, PickerItem } from './routines-api';

const set = (symbolId: string, setId = 'test-set') => ({ setId, setVersion: '1.0.0', symbolId });
const item = (symbolId: string, setId = 'test-set'): PickerItem => ({
  conceptId: `c.${symbolId}`,
  category: 'daily',
  symbol: set(symbolId, setId),
  name: symbolId,
  imageUrl: null,
});
const step: DraftStep = {
  id: 's1',
  conceptId: 'c.up',
  label: 'Opstaan',
  time: null,
  symbol: { kind: 'set', ...set('up') },
  method: 'hybrid-retrieval',
  candidates: [],
  flagged: false,
  doneBox: false,
  locationCopy: false,
};
const ids = (items: PickerItem[]) => items.map((i) => i.symbol.symbolId);

describe('alternativesFor', () => {
  it('drops the step’s current symbol and keeps the order', () => {
    expect(ids(alternativesFor(step, [item('a'), item('up'), item('b')]))).toEqual(['a', 'b']);
  });

  it('keeps the same symbol ID from another set', () => {
    expect(ids(alternativesFor(step, [item('up', 'other-set')]))).toEqual(['up']);
  });

  it('drops duplicates', () => {
    expect(ids(alternativesFor(step, [item('a'), item('b'), item('a')]))).toEqual(['a', 'b']);
  });

  it('gives at most 5, or `max`', () => {
    const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => item(id));
    expect(ids(alternativesFor(step, seven))).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(ids(alternativesFor(step, seven, 2))).toEqual(['a', 'b']);
  });

  it('is empty for no results, or only the current symbol', () => {
    expect(alternativesFor(step, [])).toEqual([]);
    expect(alternativesFor(step, [item('up'), item('up')])).toEqual([]);
  });

  it('keeps every result for a step without a set symbol', () => {
    const unresolved: DraftStep = { ...step, symbol: { kind: 'unresolved' } };
    expect(ids(alternativesFor(unresolved, [item('up'), item('a')]))).toEqual(['up', 'a']);
  });
});
