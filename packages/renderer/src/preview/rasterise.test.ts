// Cursor review note on #63 (S24-2): the preview must not let pdfjs compile code from a PDF
// (`isEvalSupported: false`). pdfjs-dist 6 removed that option together with every eval path:
// fonts are drawn as paths and PostScript functions run in an interpreter or WebAssembly. This
// guard fails when an upgrade brings either back, so the option gets set again then.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

const pdfjsDir = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));

describe('pdfjs-dist used by the rasteriser', () => {
  it.each(['pdf.mjs', 'pdf.worker.mjs'])('legacy/build/%s has no eval path', async (file) => {
    const source = await readFile(join(pdfjsDir, 'legacy', 'build', file), 'utf8');
    expect(source).not.toContain('isEvalSupported');
    expect(source).not.toMatch(/\bnew Function\b|\beval\(/);
  });
});
