// Dev CLI: `pnpm render examples/nl-BE-ochtend.routine.json --out out.pdf --rebind`.
// Symbols come from the sets the `development` profile enables, imported into memory
// (no database, no network). The schema examples point at a set that is not imported:
// --rebind maps their steps onto the enabled set by concept ID. A set whose bundle is not in
// the repo needs --symbol-source <dir> (the local download); --profile test uses the
// placeholder set in the repo instead. Prints IDs and counts only.
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrateRoutine } from '@picto/schema';
import { SymbolNotFoundError } from '@picto/symbols';
import { RenderError } from '../render/errors.js';
import { createRenderer } from '../render/renderer.js';
import { loadTestLibrary } from '../testing/fixture-library.js';
import { parseRenderArgs } from './render-args.js';

const SCHEMA_DIR = fileURLToPath(new URL('../../../schema/', import.meta.url));

/** The path as given, else relative to packages/schema (so `examples/...` works from the root). */
function routinePath(path: string): string {
  const direct = resolve(path);
  return existsSync(direct) ? direct : join(SCHEMA_DIR, path);
}

async function main() {
  const args = parseRenderArgs(process.argv.slice(2));
  const data: unknown = JSON.parse(await readFile(routinePath(args.routine), 'utf8'));
  // A saved routine may be of an older schemaVersion: migrate, then validate. An unknown
  // version throws MigrationError (version only, no content).
  const checked = migrateRoutine(data);
  if (!checked.ok) {
    console.error(`invalid routine: ${checked.issues.map((i) => i.path).join(', ')}`);
    process.exitCode = 1;
    return;
  }
  const lib = await loadTestLibrary(args.profile ?? 'development', args.symbolSource);
  const routine = args.rebind ? lib.rebind(checked.value) : checked.value;
  const result = await createRenderer(lib).render(routine);
  await writeFile(args.out, result.pdf);
  console.log(
    `${args.out}: ${result.pageCount} page(s), ${result.template} ${result.templateVersion}, Typst ${result.typstVersion}`,
  );
}

main().catch((error: unknown) => {
  if (error instanceof RenderError)
    console.error(`render refused (${error.code}): ${error.message}`);
  else if (error instanceof SymbolNotFoundError) {
    console.error(`${error.message}; add --rebind to use the development set`);
  } else console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
