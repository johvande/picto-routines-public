// PDF export (S-25, PDF-01, PDF-05): the stored routine, migrated and validated, rendered to
// the real PDF within a byte ceiling and a time limit. Implements the API routines module's
// `RoutineExportPort` by shape.
import type { Routine } from '@picto/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRenderer, type Renderer, type RenderResult } from '../render/renderer.js';
import { loadExample } from '../testing/examples.js';
import { loadTestLibrary, type TestLibrary } from '../testing/fixture-library.js';
import { createTypstEngine, type TypstEngine } from '../typst/engine.js';
import { PreviewInputError } from '../preview/preview.js';
import {
  EXPORT_MAX_BYTES,
  EXPORT_TIMEOUT_MS,
  PdfTooLargeError,
  RenderTimeoutError,
  createRoutineExport,
} from './export.js';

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

const asDocument = (routine: Routine) => routine as unknown as Record<string, unknown>;
const PDF_MAGIC = '%PDF-';

describe('createRoutineExport', () => {
  it('has a 20 MiB ceiling and a 30 s time limit', () => {
    expect(EXPORT_MAX_BYTES).toBe(20 * 1024 * 1024);
    expect(EXPORT_TIMEOUT_MS).toBe(30_000);
  });

  it('renders the stored routine to the same PDF every time', async () => {
    const exporter = createRoutineExport({ renderer });
    const first = await exporter.render(asDocument(ochtend));
    const second = await exporter.render(asDocument(ochtend));
    expect(Buffer.from(first.pdf.subarray(0, 5)).toString('latin1')).toBe(PDF_MAGIC);
    expect(first.pageCount).toBeGreaterThan(0);
    expect(Buffer.from(second.pdf).equals(Buffer.from(first.pdf))).toBe(true);
  });

  it('refuses a document that is not a routine', async () => {
    const exporter = createRoutineExport({ renderer });
    await expect(exporter.render({ schemaVersion: '1.0.0' })).rejects.toBeInstanceOf(
      PreviewInputError,
    );
  });

  it('refuses a PDF over the byte ceiling with pdf-too-large', async () => {
    const exporter = createRoutineExport({ renderer, maxBytes: 100 });
    const error = await exporter.render(asDocument(ochtend)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PdfTooLargeError);
    expect((error as PdfTooLargeError).code).toBe('pdf-too-large');
  });

  it('gives up after the time limit with render-timeout', async () => {
    const slow: Renderer = {
      ...renderer,
      render: () => new Promise<RenderResult>(() => undefined),
    };
    const exporter = createRoutineExport({ renderer: slow, timeoutMs: 20 });
    const error = await exporter.render(asDocument(ochtend)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RenderTimeoutError);
    expect((error as RenderTimeoutError).code).toBe('render-timeout');
  });

  it('swallows a render that fails after the time limit already answered', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const late: Renderer = {
        ...renderer,
        render: () =>
          new Promise<RenderResult>((_, reject) => setTimeout(() => reject(new Error('late')), 40)),
      };
      const exporter = createRoutineExport({ renderer: late, timeoutMs: 10 });
      const error = await exporter.render(asDocument(ochtend)).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(RenderTimeoutError);
      await new Promise((r) => setTimeout(r, 80));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
