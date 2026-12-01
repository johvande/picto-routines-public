// Writes the golden PDFs and PNGs (QA-04): `pnpm --filter @picto/renderer golden:update`.
// Review the new files before committing; the golden tests never write anything.
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { GOLDEN_CASES, GOLDEN_DIR, goldenPdfPath, goldenPngPath } from '../src/golden/cases.js';
import { createRenderer } from '../src/render/renderer.js';
import { loadTestLibrary } from '../src/testing/fixture-library.js';
import { rasterisePdf } from '../src/testing/raster.js';
import { createTypstEngine } from '../src/typst/engine.js';

const lib = await loadTestLibrary();
const engine = await createTypstEngine();
const renderer = createRenderer({ ...lib, engine });
try {
  for (const template of new Set(GOLDEN_CASES.map((c) => c.template))) {
    const dir = `${GOLDEN_DIR}${template}`;
    await mkdir(dir, { recursive: true });
    // Only files this script writes live here; clear them so no stale page survives.
    for (const file of await readdir(dir)) {
      if (file.endsWith('.pdf') || file.endsWith('.png')) await rm(`${dir}/${file}`);
    }
  }
  for (const c of GOLDEN_CASES) {
    const result = await renderer.render(await c.build(lib));
    await writeFile(goldenPdfPath(c), result.pdf);
    const pages = await rasterisePdf(result.pdf);
    for (const [i, png] of pages.entries()) await writeFile(goldenPngPath(c, i + 1), png);
    console.log(`${c.template}/${c.name}: ${result.pageCount} page(s)`);
  }
} finally {
  engine.close();
}
