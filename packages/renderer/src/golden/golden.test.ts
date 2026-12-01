// Golden PDF and PNG tests (QA-04, template-spec section 6). Run by `pnpm test` and by
// `pnpm test:pdf`. They never write files: regenerate with
// `pnpm --filter @picto/renderer golden:update` and review the diff.
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRenderer, type RenderResult } from '../render/renderer.js';
import { loadTestLibrary, type TestLibrary } from '../testing/fixture-library.js';
import { inspectPdf } from '../testing/pdf.js';
import { MAX_DIFF_RATIO, diffPng, rasterisePdf } from '../testing/raster.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { GOLDEN_CASES, GOLDEN_DIR, caseKey, goldenPdfPath, goldenPngPath } from './cases.js';

let lib: TestLibrary;
let engine: TypstEngine;
const rendered = new Map<string, RenderResult>();

beforeAll(async () => {
  lib = await loadTestLibrary();
  engine = await createTypstEngine();
  const renderer = createRenderer({ ...lib, engine });
  for (const c of GOLDEN_CASES) rendered.set(caseKey(c), await renderer.render(await c.build(lib)));
});
afterAll(() => engine.close());

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const UPDATE = 'run pnpm --filter @picto/renderer golden:update and review the new files';

describe.each(GOLDEN_CASES)('golden $template/$name', (c) => {
  const result = () => {
    const r = rendered.get(caseKey(c));
    if (!r) throw new Error(`${c.name} not rendered`);
    return r;
  };

  it('is byte-identical to the committed PDF (pinned Typst)', async () => {
    expect(existsSync(goldenPdfPath(c)), `missing golden: ${UPDATE}`).toBe(true);
    const golden = await readFile(goldenPdfPath(c));
    expect(sha256(result().pdf), `PDF changed: ${UPDATE}`).toBe(sha256(golden));
  });

  it('matches the committed PNG pages within the visual tolerance', async () => {
    const pages = await rasterisePdf(result().pdf);
    expect(pages.length).toBe(result().pageCount);
    for (const [i, png] of pages.entries()) {
      const path = goldenPngPath(c, i + 1);
      expect(existsSync(path), `missing golden: ${UPDATE}`).toBe(true);
      const diff = await diffPng(png, await readFile(path));
      expect(diff.sameSize, `page ${i + 1} size`).toBe(true);
      expect(diff.ratio, `page ${i + 1}: ${diff.differing} pixels differ`).toBeLessThanOrEqual(
        MAX_DIFF_RATIO,
      );
    }
  });

  it('has the attribution footer on every page and only the embedded fonts', async () => {
    const pdf = await inspectPdf(result().pdf);
    expect(pdf.fonts).toEqual(['NotoSans-Bold', 'NotoSans-Regular']);
    for (const text of pdf.pageTexts) {
      expect(text).toContain('Placeholder symbols generated for development (CC0 1.0)');
    }
  });
});

describe('golden folder', () => {
  it('has one case per template and name (same names repeat across templates)', () => {
    const keys = GOLDEN_CASES.map(caseKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('holds no files without a case (stale goldens are removed)', () => {
    const expected = new Set(
      GOLDEN_CASES.flatMap((c) => {
        const r = rendered.get(caseKey(c));
        const pages = Array.from({ length: r?.pageCount ?? 0 }, (_, i) => goldenPngPath(c, i + 1));
        return [goldenPdfPath(c), ...pages];
      }),
    );
    const templates = existsSync(GOLDEN_DIR)
      ? readdirSync(GOLDEN_DIR, { withFileTypes: true }).filter((e) => e.isDirectory())
      : [];
    const files = templates.flatMap((t) =>
      readdirSync(`${GOLDEN_DIR}${t.name}`).map((f) => `${GOLDEN_DIR}${t.name}/${f}`),
    );
    expect(files.filter((f) => !expected.has(f))).toEqual([]);
  });
});

describe('visual diff', () => {
  it('reports zero differing pixels for the same page and catches a changed label', async () => {
    const renderer = createRenderer({ ...lib, engine });
    const base = await (GOLDEN_CASES[0]?.build(lib) ?? Promise.reject(new Error('no case')));
    const [a] = await rasterisePdf((await renderer.render(base)).pdf);
    const steps = base.steps.map((s, i) => (i === 0 ? { ...s, label: 'Wakker worden' } : s));
    const [b] = await rasterisePdf(
      (await renderer.render({ ...base, steps: steps as typeof base.steps })).pdf,
    );
    if (!a || !b) throw new Error('no page');
    expect((await diffPng(a, a)).differing).toBe(0);
    expect((await diffPng(a, b)).differing).toBeGreaterThan(0);
  });
});
