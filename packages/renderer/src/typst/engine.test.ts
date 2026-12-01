import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inspectPdf } from '../testing/pdf.js';
import {
  PINNED_TYPST_VERSION,
  TYPST_VERSION_FILE,
  createTypstEngine,
  type TypstEngine,
} from './engine.js';

const doc = `#set text(font: "Noto Sans", fallback: false)
#set document(title: "T", date: datetime(year: 2026, month: 1, day: 2, hour: 3, minute: 4, second: 5))
Hallo #context [#metadata((kind: "probe", page: here().page(), y: here().position().y / 1mm)) <picto-layout>]`;

describe('typst engine', () => {
  let engine: TypstEngine;
  beforeAll(async () => {
    engine = await createTypstEngine();
  });
  afterAll(() => engine.close());

  it('runs the Typst version pinned in typst-version.txt (PDF-01)', () => {
    expect(readFileSync(TYPST_VERSION_FILE, 'utf8').trim()).toBe('0.14.2');
    expect(PINNED_TYPST_VERSION).toBe('0.14.2');
    expect(engine.version).toBe(PINNED_TYPST_VERSION);
  });

  it('gives the same bytes for the same input, fresh or reused engine', async () => {
    const input = { mainContent: doc, files: new Map(), inputs: {} };
    const first = engine.compile(input).pdf;
    const second = engine.compile(input).pdf;
    const fresh = await createTypstEngine();
    try {
      expect(Buffer.compare(first, second)).toBe(0);
      expect(Buffer.compare(first, fresh.compile(input).pdf)).toBe(0);
    } finally {
      fresh.close();
    }
  });

  it('embeds only the renderer fonts, never a host font', async () => {
    const { pdf } = engine.compile({ mainContent: doc, files: new Map(), inputs: {} });
    expect((await inspectPdf(pdf)).fonts).toEqual(['NotoSans-Regular']);
  });

  it('returns page count and layout marks with page and y in mm', () => {
    const result = engine.compile({ mainContent: doc, files: new Map(), inputs: {} });
    expect(result.pages).toBe(1);
    expect(result.layout).toHaveLength(1);
    expect(result.layout[0]).toMatchObject({ kind: 'probe', page: 1 });
    expect(result.layout[0]?.y).toBeGreaterThan(0);
  });

  it('does not leak files from one compile into the next', () => {
    const uses = '#image("/assets/a.svg")';
    const svg = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>',
    );
    expect(() =>
      engine.compile({ mainContent: uses, files: new Map([['/assets/a.svg', svg]]), inputs: {} }),
    ).not.toThrow();
    expect(() => engine.compile({ mainContent: uses, files: new Map(), inputs: {} })).toThrow(
      /Typst compile failed/,
    );
  });
});
