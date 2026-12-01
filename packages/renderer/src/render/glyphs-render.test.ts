// Glyph check (S-18, I18N-03, PDF-04): the Greek and Bulgarian samples print with the right
// glyphs on every template. The PDF text layer is read back with pdfjs: a missing or wrong
// glyph would come back as another character, U+FFFD or nothing. Runs in `pnpm test`, so
// the CI test step runs it.
import type { Paper, Routine } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExample, unpinned } from '../testing/examples.js';
import { loadTestLibrary, type TestLibrary } from '../testing/fixture-library.js';
import { inspectPdf } from '../testing/pdf.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { missingCodePoints } from './glyphs.js';
import { TEMPLATES, type TemplateId } from './model.js';
import { createRenderer } from './renderer.js';

let lib: TestLibrary;
let engine: TypstEngine;

beforeAll(async () => {
  lib = await loadTestLibrary();
  engine = await createTypstEngine();
});
afterAll(() => engine.close());

const PAPER: Record<TemplateId, Paper> = {
  'vertical-strip': { size: 'A4', orientation: 'portrait' },
  'horizontal-row': { size: 'A4', orientation: 'landscape' },
  'cut-out-cards': { size: 'A4', orientation: 'portrait' },
  'now-next': { size: 'A4', orientation: 'landscape' },
};

const SAMPLES = [
  ['el-GR', 'el-GR-smoke-test.routine.json', /\p{Script=Greek}/u],
  ['bg-BG', 'bg-BG-smoke-test.routine.json', /\p{Script=Cyrillic}/u],
] as const;

const cases = SAMPLES.flatMap(([locale, file, script]) =>
  (Object.keys(TEMPLATES) as TemplateId[]).map((t) => [locale, t, file, script] as const),
);

describe('Greek and Bulgarian glyphs', () => {
  it.each(cases)(
    '%s on %s: every label prints with its own characters',
    async (_, template, file, script) => {
      const example = lib.rebind(await loadExample(file));
      const routine: Routine = {
        ...example,
        layout: { ...unpinned(example.layout), template, paper: PAPER[template] },
      };
      const labels = routine.steps.map((s) => s.label);
      expect(labels.every((l) => script.test(l))).toBe(true);
      expect(missingCodePoints([routine.title, ...labels])).toEqual([]);

      const result = await createRenderer({ ...lib, engine }).render(routine);
      expect(result.warnings).toEqual([]);
      const pdf = await inspectPdf(result.pdf);
      const text = pdf.pageTexts.join(' ').normalize('NFC');
      expect(text).not.toContain('\u{FFFD}');
      for (const label of labels) {
        for (const word of label.split(' ')) expect(text).toContain(word.normalize('NFC'));
      }
      // now-next has no on-page title (S17-5).
      if (template !== 'now-next') {
        for (const word of routine.title.split(' ')) expect(text).toContain(word);
      }
      expect(pdf.fonts.every((f) => f === 'NotoSans-Regular' || f === 'NotoSans-Bold')).toBe(true);
    },
  );
});
