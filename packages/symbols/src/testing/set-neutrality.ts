// Helper for the set-neutrality test: finds symbol set names in JS, TS or Typst source.
// A light tokenizer, not a parser: it knows // and /* */ comments and quoted strings, but
// not regex literals or template expressions, and set IDs are only found as a whole string,
// an `<id>/` prefix or an `/<id>/` segment. Good enough as a guard; not a proof.

export interface SetNames {
  /** Registered set IDs. Flagged when a string literal uses one as a value or path segment. */
  setIds: string[];
  /** Distinctive set names (for example a publisher's name). Flagged anywhere outside comments. */
  brands: string[];
}

/** Splits source into code (string literals kept, comments dropped) and string literal contents. */
function scan(source: string): { code: string; strings: string[] } {
  let code = '';
  const strings: string[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
    } else if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
      code += ' ';
    } else if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < source.length && source[j] !== ch) j += source[j] === '\\' ? 2 : 1;
      const content = source.slice(i + 1, j);
      strings.push(content);
      code += `${ch}${content}${ch}`;
      i = j + 1;
    } else {
      code += ch;
      i += 1;
    }
  }
  return { code, strings };
}

export function findSetMentions(source: string, names: SetNames): string[] {
  const { code, strings } = scan(source);
  const lower = code.toLowerCase();
  const found = new Set<string>();
  for (const brand of names.brands) if (lower.includes(brand.toLowerCase())) found.add(brand);
  for (const id of names.setIds) {
    const used = strings.some((s) => s === id || s.startsWith(`${id}/`) || s.includes(`/${id}/`));
    if (used) found.add(id);
  }
  return [...found].sort();
}
