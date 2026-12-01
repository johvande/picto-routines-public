import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Child } from '../children/children-api';
import {
  LAST_CHILD_KEY,
  chooseChild,
  forgetLastChild,
  readLastChild,
  rememberChild,
} from './last-child';

const child = (id: string): Child => ({
  id,
  nickname: id,
  ageBand: null,
  consent: { given: true, wordingVersion: 'v1' },
});
const [a, b] = [child('a'), child('b')] as const;

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const throwingStore = {
  getItem: () => {
    throw new Error('denied');
  },
  setItem: () => {
    throw new Error('denied');
  },
  removeItem: () => {
    throw new Error('denied');
  },
};

describe('chooseChild', () => {
  it('prefers the child in the address', () => {
    expect(chooseChild([a, b], 'b', 'a')).toBe('b');
  });
  it('ignores an address that is not one of the children', () => {
    expect(chooseChild([a, b], 'zzz', 'b')).toBe('b');
  });
  it('falls back to the first child when the stored one is gone', () => {
    expect(chooseChild([a, b], undefined, 'gone')).toBe('a');
  });
  it('is undefined without children', () => {
    expect(chooseChild([], 'a', 'a')).toBeUndefined();
  });
});

describe('last child storage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('remembers one ID under one key', () => {
    const store = memoryStore();
    rememberChild('c1', store);
    expect(readLastChild(store)).toBe('c1');
    expect([...store.data]).toEqual([[LAST_CHILD_KEY, 'c1']]);
    expect(LAST_CHILD_KEY).toBe('picto.lastChild');
  });

  it('forgets it', () => {
    const store = memoryStore();
    rememberChild('c1', store);
    forgetLastChild(store);
    expect(readLastChild(store)).toBeUndefined();
  });

  it('never throws when storage is denied', () => {
    expect(readLastChild(throwingStore)).toBeUndefined();
    expect(() => rememberChild('c1', throwingStore)).not.toThrow();
    expect(() => forgetLastChild(throwingStore)).not.toThrow();
  });

  it('uses localStorage by default, and copes with there being none', () => {
    const store = memoryStore();
    vi.stubGlobal('localStorage', store);
    rememberChild('c9');
    expect(readLastChild()).toBe('c9');
    forgetLastChild();
    expect(store.data.size).toBe(0);
    vi.stubGlobal('localStorage', undefined);
    expect(readLastChild()).toBeUndefined();
    expect(() => rememberChild('c9')).not.toThrow();
  });
});
