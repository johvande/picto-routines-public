import { describe, expect, it } from 'vitest';
import { parseExemplarSet, UnicodeSetError } from './unicode-set.js';

describe('parseExemplarSet', () => {
  it('splits single characters on pattern white space', () => {
    expect(parseExemplarSet('[aáä b c]')).toEqual(['a', 'á', 'ä', 'b', 'c']);
  });

  it('reads {...} strings, including combining marks, as one element', () => {
    expect(parseExemplarSet('[{ij}{íj́} {dž}]')).toEqual(['ij', 'íj́', 'dž']);
  });

  it('unescapes backslash escapes and \\u escapes', () => {
    expect(parseExemplarSet('[\\- \\: \\[ \\] \\\\ \\& \\u00E9]')).toEqual([
      '-',
      ':',
      '[',
      ']',
      '\\',
      '&',
      'é',
    ]);
  });

  it('keeps NBSP and narrow NBSP as members (CLDR number separators)', () => {
    expect(parseExemplarSet('[   , %]')).toEqual([' ', ' ', ',', '%']);
  });

  it('expands ranges', () => {
    expect(parseExemplarSet('[a-d x]')).toEqual(['a', 'b', 'c', 'd', 'x']);
  });

  it('normalises to NFC and removes duplicates', () => {
    expect(parseExemplarSet('[{é} é]')).toEqual(['é']);
  });

  it('rejects syntax it does not support instead of guessing', () => {
    expect(() => parseExemplarSet('[[a-z]-[q]]')).toThrow(UnicodeSetError);
    expect(() => parseExemplarSet('[^a]')).toThrow(UnicodeSetError);
    expect(() => parseExemplarSet('a b')).toThrow(UnicodeSetError);
    expect(() => parseExemplarSet('[{ab]')).toThrow(UnicodeSetError);
  });
});
