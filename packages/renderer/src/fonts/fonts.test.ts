// Guards packages/renderer/fonts/ (S-15): committed files match the pinned
// packages, coverage.md is current, the manifest default follows the PDF-04
// rule, and the font stack draws every character of the example routines,
// including the Greek and Bulgarian smoke tests (I18N-03).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { create, type Font } from 'fontkit';
import { describe, expect, it } from 'vitest';
import { hasFullCoverage } from './coverage.js';
import {
  DEFAULT_FONT_ID,
  FALLBACK_FONT_ID,
  FONT_CANDIDATES,
  FONT_STACK,
  FONTS_DIR,
  fontCandidate,
} from './manifest.js';
import { buildCoverageReport, checkFontsDir } from './report.js';

const EXAMPLES_DIR = fileURLToPath(new URL('../../../schema/examples/', import.meta.url));

function loadFace(file: string): Font {
  const font = create(readFileSync(join(FONTS_DIR, file)));
  if ('fonts' in font) throw new Error(`${file} is a collection`);
  return font;
}

function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(strings);
  return [];
}

describe('fonts/', () => {
  it('matches the pinned packages and coverage.md is up to date', async () => {
    expect(await checkFontsDir()).toEqual([]);
  });

  it('DEFAULT_FONT_ID is the PDF-04 pick and has full coverage', async () => {
    const report = await buildCoverageReport();
    expect(report.pick.defaultId).toBe(DEFAULT_FONT_ID);
    expect(report.pick.fallbackId).toBe(FALLBACK_FONT_ID);
    const coverage = report.coverages.find((c) => c.font.id === DEFAULT_FONT_ID);
    expect(coverage && hasFullCoverage(coverage)).toBe(true);
  });

  it('commits an OFL licence next to every font', () => {
    for (const font of FONT_CANDIDATES) {
      expect(font.licence).toBe('OFL-1.1');
      const text = readFileSync(join(FONTS_DIR, font.licenceFile), 'utf8');
      expect(text).toContain('SIL Open Font License, Version 1.1');
    }
  });

  it('puts the default first and the Noto fallback last in the font stack', () => {
    expect(FONT_STACK[0]).toBe(fontCandidate(DEFAULT_FONT_ID).family);
    expect(FONT_STACK.at(-1)).toBe(fontCandidate(FALLBACK_FONT_ID).family);
  });

  const examples = readdirSync(EXAMPLES_DIR).filter((f) => f.endsWith('.routine.json'));
  const stackFaces = [...new Set([DEFAULT_FONT_ID, FALLBACK_FONT_ID])].map((id) =>
    fontCandidate(id).faces.map((face) => loadFace(face.file)),
  );

  it('finds the Greek and Bulgarian smoke-test routines', () => {
    expect(examples).toEqual(
      expect.arrayContaining(['el-GR-smoke-test.routine.json', 'bg-BG-smoke-test.routine.json']),
    );
  });

  it.each(examples)('the font stack draws every character of %s', (example) => {
    const routine: unknown = JSON.parse(readFileSync(join(EXAMPLES_DIR, example), 'utf8'));
    const text = strings(routine).join('').normalize('NFC');
    const missing = [...new Set(text)].filter((char) => {
      const cp = char.codePointAt(0) ?? 0;
      // Per weight, some font in the stack must have the glyph.
      return [0, 1].some(
        (face) => !stackFaces.some((faces) => faces[face]?.hasGlyphForCodePoint(cp)),
      );
    });
    expect(missing).toEqual([]);
  });
});
