// The one place that talks to Typst (PDF-01). Typst 0.14.2 comes from the typst.ts NAPI
// wrapper, pinned exactly in package.json (ADR-0040 S-14 addendum, open question S14-1).
// Fonts are passed as blobs from packages/renderer/fonts (S-15); templates turn font
// fallback off, so a host font can only appear if it has the same family name, and the
// golden PDFs (byte compare) catch that.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeCompiler } from '@myriaddreamin/typst-ts-node-compiler';
import { DEFAULT_FONT_ID, FALLBACK_FONT_ID, FONTS_DIR, fontCandidate } from '../fonts/manifest.js';

export const PACKAGE_DIR = fileURLToPath(new URL('../../', import.meta.url));
export const TYPST_VERSION_FILE = join(PACKAGE_DIR, 'typst-version.txt');
export const PINNED_TYPST_VERSION = readFileSync(TYPST_VERSION_FILE, 'utf8').trim();

export class TypstVersionMismatchError extends Error {
  override name = 'TypstVersionMismatchError';
  constructor(found: string) {
    super(`Typst ${found} found, typst-version.txt pins ${PINNED_TYPST_VERSION}`);
  }
}

export class TypstCompileError extends Error {
  override name = 'TypstCompileError';
  constructor(readonly diagnostics: unknown) {
    super('Typst compile failed');
  }
}

/** Position probe a template emits as `metadata` labelled `<picto-layout>`. */
export interface LayoutMark {
  kind: string;
  page: number;
  /** Distance from the top of the page, in millimetres. */
  y: number;
  [key: string]: unknown;
}

export interface TypstInput {
  /** Main file inside the package directory, for example templates/x/1.0.0/main.typ. */
  mainPath?: string;
  /** Main file content, for tests. Exclusive with mainPath. */
  mainContent?: string;
  /** Virtual files by absolute Typst path (for example /assets/<sha>.svg). */
  files: ReadonlyMap<string, Uint8Array>;
  inputs: Record<string, string>;
  /** PDF creation date in seconds since the epoch. */
  creationTimestamp?: number;
}

export interface TypstOutput {
  pdf: Buffer;
  pages: number;
  layout: LayoutMark[];
}

export interface TypstEngine {
  readonly version: string;
  compile(input: TypstInput): TypstOutput;
  close(): void;
}

/** Font files of the font stack: the S-15 default plus its fallback, Regular and Bold. */
export async function fontBlobs(): Promise<Buffer[]> {
  const ids = [...new Set([DEFAULT_FONT_ID, FALLBACK_FONT_ID])];
  const files = ids.flatMap((id) => fontCandidate(id).faces.map((face) => face.file));
  return Promise.all(files.map((file) => readFile(join(FONTS_DIR, file))));
}

function isLayoutMark(value: unknown): value is LayoutMark {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v['kind'] === 'string' && typeof v['page'] === 'number' && typeof v['y'] === 'number'
  );
}

function queryVersion(compiler: NodeCompiler): string {
  const probe = compiler.compile({ mainFileContent: '#metadata(str(sys.version)) <v>' }).result;
  const found: unknown = probe ? compiler.query(probe, { selector: '<v>', field: 'value' }) : [];
  return Array.isArray(found) && typeof found[0] === 'string' ? found[0] : 'unknown';
}

export async function createTypstEngine(): Promise<TypstEngine> {
  const compiler = NodeCompiler.create({
    workspace: PACKAGE_DIR,
    fontArgs: [{ fontBlobs: await fontBlobs() }],
  });
  const version = queryVersion(compiler);
  if (version !== PINNED_TYPST_VERSION) throw new TypstVersionMismatchError(version);
  return {
    version,
    compile(input) {
      // Every render starts from the same virtual file set, so nothing carries over.
      compiler.resetShadow();
      for (const [path, bytes] of input.files) {
        compiler.mapShadow(join(PACKAGE_DIR, path), Buffer.from(bytes));
      }
      const args =
        input.mainPath !== undefined
          ? { mainFilePath: join(PACKAGE_DIR, input.mainPath), inputs: input.inputs }
          : { mainFileContent: input.mainContent ?? '', inputs: input.inputs };
      const compiled = compiler.compile(args);
      const document = compiled.result;
      if (!document || compiled.hasError()) {
        const error = compiled.takeError();
        throw new TypstCompileError(error ? compiler.fetchDiagnostics(error) : undefined);
      }
      const marks: unknown = compiler.query(document, {
        selector: '<picto-layout>',
        field: 'value',
      });
      const pdf = compiler.pdf(
        document,
        input.creationTimestamp === undefined ? {} : { creationTimestamp: input.creationTimestamp },
      );
      return {
        pdf,
        pages: document.numOfPages,
        layout: Array.isArray(marks) ? marks.filter(isLayoutMark) : [],
      };
    },
    close() {
      compiler.evictCache(0);
    },
  };
}
