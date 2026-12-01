// Preview of the real PDF as page images (S-24, PDF-07): the renderer's PDF, rasterised.
import type { Routine, Step } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UnresolvedStepsError } from '../render/errors.js';
import { createRenderer, type Renderer, type RenderResult } from '../render/renderer.js';
import { PdfTooLargeError, RenderTimeoutError } from '../export/export.js';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, type TestLibrary } from '../testing/fixture-library.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import {
  PREVIEW_DPI,
  PREVIEW_MAX_BYTES,
  PREVIEW_MAX_PAGES,
  PREVIEW_MAX_PAGE_PIXELS,
  PREVIEW_MAX_PDF_BYTES,
  PREVIEW_TIMEOUT_MS,
  PreviewInputError,
  PreviewTooLargeError,
  createRoutinePreview,
  type PageRasteriser,
} from './preview.js';
import { createPdfjsRasteriser } from './rasterise.js';

let lib: TestLibrary;
let engine: TypstEngine;
let renderer: Renderer;
let ochtend: Routine;

beforeAll(async () => {
  lib = await loadTestLibrary();
  engine = await createTypstEngine();
  renderer = createRenderer({ ...lib, engine });
  ochtend = lib.rebind(await loadExample('nl-BE-ochtend.routine.json'));
});
afterAll(() => engine.close());

/** Width and height from the PNG IHDR chunk. */
function pngSize(png: Uint8Array): { width: number; height: number } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function withSteps(routine: Routine, count: number): Routine {
  const steps = Array.from({ length: count }, (_, i) => ({
    ...(routine.steps[i % routine.steps.length] as Step),
    id: `s${i + 1}`,
  }));
  return { ...routine, steps: steps as Routine['steps'] };
}

const asDocument = (routine: Routine) => routine as unknown as Record<string, unknown>;

describe('createRoutinePreview', () => {
  it('previews at 96 dpi and at most 12 pages', () => {
    expect(PREVIEW_DPI).toBe(96);
    expect(PREVIEW_MAX_PAGES).toBe(12);
  });

  // Cursor review note on #63 (S24-2): the preview renders on request, so it has the export's
  // guards plus pixel and byte ceilings on the page images.
  it('has a 20 MiB PDF ceiling, a 30 s time limit and pixel and byte ceilings', () => {
    expect(PREVIEW_MAX_PDF_BYTES).toBe(20 * 1024 * 1024);
    expect(PREVIEW_TIMEOUT_MS).toBe(30_000);
    expect(PREVIEW_MAX_PAGE_PIXELS).toBe(4_000_000);
    expect(PREVIEW_MAX_BYTES).toBe(32 * 1024 * 1024);
  });

  it('refuses a PDF over the byte ceiling with pdf-too-large, before rasterising', async () => {
    let rasterised = 0;
    const rasteriser: PageRasteriser = {
      rasterise: async () => ((rasterised += 1), []),
    };
    const preview = createRoutinePreview({ renderer, rasteriser, maxPdfBytes: 100 });
    const error = await preview.preview(asDocument(ochtend)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PdfTooLargeError);
    expect(rasterised).toBe(0);
  });

  it('refuses page images over the byte ceiling with preview-too-large', async () => {
    const rasteriser: PageRasteriser = {
      rasterise: async () => [new Uint8Array(60), new Uint8Array(60)],
    };
    const preview = createRoutinePreview({ renderer, rasteriser, maxBytes: 100 });
    const error = await preview.preview(asDocument(ochtend)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PreviewTooLargeError);
    expect((error as PreviewTooLargeError).code).toBe('preview-too-large');
  });

  it('gives up after the time limit with render-timeout, in the render or the rasteriser', async () => {
    const slow: Renderer = { render: () => new Promise<RenderResult>(() => undefined) };
    const stuck: PageRasteriser = { rasterise: () => new Promise(() => undefined) };
    for (const deps of [{ renderer: slow }, { renderer, rasteriser: stuck }]) {
      const preview = createRoutinePreview({ ...deps, timeoutMs: 20 });
      const error = await preview.preview(asDocument(ochtend)).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RenderTimeoutError);
    }
  });

  it('passes the page pixel ceiling to the rasteriser', async () => {
    const seen: unknown[] = [];
    const rasteriser: PageRasteriser = {
      rasterise: async (_pdf, opts) => (seen.push(opts), []),
    };
    await createRoutinePreview({ renderer, rasteriser }).preview(asDocument(ochtend));
    expect(seen).toEqual([{ dpi: 96, maxPages: 12, maxPagePixels: PREVIEW_MAX_PAGE_PIXELS }]);
  });

  it('rasterises the PDF the renderer made, with the page count and warnings', async () => {
    const seen: { pdf: Uint8Array; dpi: number; maxPages: number }[] = [];
    const rasteriser: PageRasteriser = {
      rasterise: async (pdf, opts) => {
        seen.push({ pdf, ...opts });
        return [Uint8Array.of(1)];
      },
    };
    const expected = await renderer.render(ochtend);
    const out = await createRoutinePreview({ renderer, rasteriser }).preview(asDocument(ochtend));
    expect(seen).toHaveLength(1);
    expect(Buffer.from(seen[0]!.pdf).equals(expected.pdf)).toBe(true);
    expect(seen[0]).toMatchObject({ dpi: 96, maxPages: 12 });
    expect(out).toEqual({
      pageCount: expected.pageCount,
      pages: [Uint8Array.of(1)],
      warnings: expected.warnings,
    });
  });

  it('gives real PNG pages of the A4 portrait PDF: 794 by 1123 px at 96 dpi', async () => {
    const out = await createRoutinePreview({ renderer }).preview(asDocument(ochtend));
    expect(out.pages).toHaveLength(out.pageCount);
    const [first] = out.pages;
    expect([...first!.subarray(0, 8)]).toEqual(PNG_SIGNATURE);
    expect(pngSize(first!)).toEqual({ width: 794, height: 1123 });
  });

  it('follows the paper: Letter landscape is 1056 by 816 px', async () => {
    const letter: Routine = {
      ...ochtend,
      layout: { ...ochtend.layout, paper: { size: 'Letter', orientation: 'landscape' } },
    };
    const out = await createRoutinePreview({ renderer }).preview(asDocument(letter));
    expect(pngSize(out.pages[0]!)).toEqual({ width: 1056, height: 816 });
  });

  it('rasterises only the first pages and reports them all', async () => {
    const cards: Routine = {
      ...withSteps(ochtend, 3),
      layout: {
        template: 'cut-out-cards',
        paper: ochtend.layout.paper,
        options: { cardsPerPage: 1 },
      },
    };
    const out = await createRoutinePreview({ renderer, maxPages: 2 }).preview(asDocument(cards));
    expect(out.pageCount).toBe(3);
    expect(out.pages).toHaveLength(2);
  });

  // A stored routine keeps the schemaVersion it was drafted with (S23b-0 made 1.1.0).
  it('reads a stored 1.0.0 routine through the schema migrations', async () => {
    const old = { ...asDocument(ochtend), schemaVersion: '1.0.0' };
    const expected = await renderer.render(ochtend);
    const out = await createRoutinePreview({ renderer }).preview(old);
    expect(out.pageCount).toBe(expected.pageCount);
  });

  it('refuses a stored document of an unknown schemaVersion, before rendering', async () => {
    let rendered = 0;
    const counting: Renderer = { render: (r) => ((rendered += 1), renderer.render(r)) };
    const future = { ...asDocument(ochtend), schemaVersion: '9.0.0' };
    await expect(createRoutinePreview({ renderer: counting }).preview(future)).rejects.toThrow(
      PreviewInputError,
    );
    expect(rendered).toBe(0);
  });

  it('refuses a stored document that is not a valid routine, before rendering', async () => {
    let rendered = 0;
    const counting: Renderer = { render: (r) => ((rendered += 1), renderer.render(r)) };
    const broken = { ...asDocument(ochtend), steps: [] };
    await expect(createRoutinePreview({ renderer: counting }).preview(broken)).rejects.toThrow(
      PreviewInputError,
    );
    expect(rendered).toBe(0);
  });

  it('passes the renderer refusals through with their code', async () => {
    const [first, ...rest] = ochtend.steps;
    const unresolved = {
      ...ochtend,
      steps: [{ ...first!, symbol: { kind: 'unresolved' } }, ...rest],
    } as Routine;
    await expect(
      createRoutinePreview({ renderer }).preview(asDocument(unresolved)),
    ).rejects.toBeInstanceOf(UnresolvedStepsError);
  });
});

describe('createPdfjsRasteriser', () => {
  it('gives one PNG per page and stops after maxPages', async () => {
    const three = await renderer.render({
      ...withSteps(ochtend, 3),
      layout: {
        template: 'cut-out-cards',
        paper: ochtend.layout.paper,
        options: { cardsPerPage: 1 },
      },
    });
    expect(three.pageCount).toBe(3);
    const rasteriser = createPdfjsRasteriser();
    expect(await rasteriser.rasterise(three.pdf, { dpi: 24, maxPages: 5 })).toHaveLength(3);
    expect(await rasteriser.rasterise(three.pdf, { dpi: 24, maxPages: 1 })).toHaveLength(1);
  });

  it('lowers the resolution of a page over the pixel ceiling instead of drawing it in full', async () => {
    const { pdf } = await renderer.render(ochtend);
    // A4 at 96 dpi is 794 by 1123 px (891 662 px); 200 000 px is about half of each side.
    const [page] = await createPdfjsRasteriser().rasterise(pdf, {
      dpi: 96,
      maxPages: 1,
      maxPagePixels: 200_000,
    });
    const { width, height } = pngSize(page!);
    expect(width * height).toBeLessThanOrEqual(200_000);
    expect(width).toBeGreaterThan(350);
    expect(width / height).toBeCloseTo(794 / 1123, 2);
  });
});
