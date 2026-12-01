import { describe, expect, it } from 'vitest';
import { dropIndex } from './drag-order';

describe('dropIndex', () => {
  const midpoints = [50, 150, 250];

  it('moves the first card down past the midpoints above the pointer', () => {
    expect(dropIndex(200, midpoints, 0)).toBe(1);
    expect(dropIndex(300, midpoints, 0)).toBe(2);
  });

  it('moves the last card to the top', () => {
    expect(dropIndex(10, midpoints, 2)).toBe(0);
  });

  it('stays in place on its own midpoint or between its neighbours', () => {
    expect(dropIndex(50, midpoints, 0)).toBe(0);
    expect(dropIndex(150, midpoints, 1)).toBe(1);
    expect(dropIndex(100, midpoints, 1)).toBe(1);
    expect(dropIndex(200, midpoints, 1)).toBe(1);
  });

  it('moves the middle card one place either way', () => {
    expect(dropIndex(40, midpoints, 1)).toBe(0);
    expect(dropIndex(260, midpoints, 1)).toBe(2);
  });
});
