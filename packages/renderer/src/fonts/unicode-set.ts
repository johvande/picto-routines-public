// Parser for the UnicodeSet patterns CLDR uses for exemplar characters,
// for example `[aáä b c {ij}{íj́} \\- \\:]`. It supports the subset CLDR
// characters.json files use: single characters, `{...}` strings, backslash
// escapes (including \uXXXX) and `a-z` ranges. Nested sets, negation and
// property classes are rejected so a CLDR change cannot slip through silently.

// Pattern_White_Space separates items and is never a member. NBSP (U+00A0) and
// narrow NBSP (U+202F) are members: CLDR lists them as number separators.
const PATTERN_WHITE_SPACE = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0x200e, 0x200f, 0x2028, 0x2029,
]);

export class UnicodeSetError extends Error {
  override name = 'UnicodeSetError';
}

function isWhiteSpace(char: string): boolean {
  return PATTERN_WHITE_SPACE.has(char.codePointAt(0) ?? -1);
}

/**
 * Elements of a CLDR exemplar set, NFC-normalised, deduplicated, in pattern
 * order. An element is one character or a multi-character string such as `ij`.
 */
export function parseExemplarSet(pattern: string): string[] {
  const trimmed = pattern.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    throw new UnicodeSetError(`Not a UnicodeSet pattern: ${JSON.stringify(pattern)}`);
  }
  const chars = Array.from(trimmed.slice(1, -1));
  let i = 0;

  const fail = (message: string): never => {
    throw new UnicodeSetError(`${message} at position ${i} in ${JSON.stringify(pattern)}`);
  };

  const readEscape = (): string => {
    const next = chars[i++] ?? fail('Dangling backslash');
    if (next === 'u') {
      const hex = chars.slice(i, i + 4).join('');
      if (!/^[0-9A-Fa-f]{4}$/.test(hex)) fail('Bad \\u escape');
      i += 4;
      return String.fromCodePoint(Number.parseInt(hex, 16));
    }
    return next;
  };

  const readChar = (): string => {
    const char = chars[i++] ?? fail('Unexpected end');
    return char === '\\' ? readEscape() : char;
  };

  const elements: string[] = [];
  while (i < chars.length) {
    const char = chars[i] ?? '';
    if (isWhiteSpace(char)) {
      i++;
    } else if (char === '{') {
      i++;
      let text = '';
      while (chars[i] !== '}') {
        if (i >= chars.length) fail('Unclosed {');
        text += readChar();
      }
      i++;
      elements.push(text);
    } else if (char === '[' || char === '^' || char === '$') {
      fail(`Unsupported UnicodeSet syntax "${char}"`);
    } else if (char === '-') {
      const start = elements.pop();
      i++;
      while (isWhiteSpace(chars[i] ?? '')) i++;
      const end = readChar();
      const from = start?.codePointAt(0);
      const to = end.codePointAt(0);
      if (start === undefined || from === undefined || to === undefined) {
        return fail('Range without a start');
      }
      if ([...start].length !== 1 || to < from) fail('Bad range');
      for (let cp = from; cp <= to; cp++) elements.push(String.fromCodePoint(cp));
    } else {
      elements.push(readChar());
    }
  }

  return [...new Set(elements.map((element) => element.normalize('NFC')))];
}
