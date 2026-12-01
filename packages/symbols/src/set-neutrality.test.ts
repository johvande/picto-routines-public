import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADAPTERS, BRAND_SET_NAMES } from '../adapters/index.js';
import { findSetMentions } from './testing/set-neutrality.js';

// Acceptance criterion of S-05: no code outside packages/symbols/adapters/ names a set,
// so the launch set can change with config plus an import (symbol-set-spec section 6).

const ROOT = join(import.meta.dirname, '..', '..', '..');
// Typst templates included: a hard-coded credit line there would name a set (S-16, PDF-03).
const CODE = /\.(ts|tsx|js|mjs|cjs|typ)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '.turbo', '.git']);
const ALLOWED = [
  'packages/symbols/adapters/',
  // Throwaway renderer spike, deleted in S-16 (open question S14-3). Its footer says it uses no Sclera assets.
  'packages/renderer/spike/',
];

function codeFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) codeFiles(path, out);
    else if (CODE.test(entry.name)) out.push(path);
  }
  return out;
}

const names = {
  setIds: Object.keys(ADAPTERS),
  // A brand stays a brand when its adapter lands (S-06), so its name is flagged anywhere.
  brands: [...BRAND_SET_NAMES],
};

describe('findSetMentions', () => {
  it('flags brand names in code and strings, and set IDs used as string values', () => {
    const n = { setIds: ['demo'], brands: ['acme'] };
    expect(findSetMentions(`const s = 'Acme';`, n)).toEqual(['acme']);
    expect(findSetMentions(`import { acmeAdapter } from './x';`, n)).toEqual(['acme']);
    expect(findSetMentions(`const a = AcmeSet;`, n)).toEqual(['acme']);
    expect(findSetMentions(`const a = 'other';`, n)).toEqual([]);
    expect(findSetMentions(`run({ set: "demo" })`, n)).toEqual(['demo']);
    expect(findSetMentions('const key = `demo/1.0.0/x.svg`;', n)).toEqual(['demo']);
    expect(findSetMentions(`const demoMode = 'demonstration';`, n)).toEqual([]);
  });

  it('ignores comments but not code after them', () => {
    const n = { setIds: ['demo'], brands: ['acme'] };
    expect(findSetMentions(`// acme\n/* 'demo' */ const url = 'http://x';`, n)).toEqual([]);
    expect(findSetMentions(`/* x */ const s = 'acme';`, n)).toEqual(['acme']);
  });
});

describe('set neutrality', () => {
  it('finds no set name in code outside packages/symbols/adapters/', () => {
    const offenders: string[] = [];
    let scanned = 0;
    for (const file of codeFiles(ROOT)) {
      const rel = relative(ROOT, file).split('\\').join('/');
      if (ALLOWED.some((prefix) => rel.startsWith(prefix))) continue;
      scanned += 1;
      for (const name of findSetMentions(readFileSync(file, 'utf8'), names))
        offenders.push(`${rel}: ${name}`);
    }
    expect(scanned).toBeGreaterThan(50);
    expect(offenders).toEqual([]);
  });

  it('would catch the mentions in the allow-listed spike (the scan works on real files)', () => {
    const spike = codeFiles(join(ROOT, 'packages', 'renderer', 'spike'));
    const hits = spike.flatMap((f) => findSetMentions(readFileSync(f, 'utf8'), names));
    expect(hits.length).toBeGreaterThan(0);
  });
});
