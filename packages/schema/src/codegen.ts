import { compile, type JSONSchema } from 'json-schema-to-typescript';
import { format, resolveConfig } from 'prettier';
import { fileURLToPath } from 'node:url';
import { schemas, type SchemaFile } from './schemas.js';

/** Where the generated type files live, relative to this package. */
export const GENERATED_DIR = fileURLToPath(new URL('./generated/', import.meta.url));

/** Generated file name per schema file. */
export const generatedFiles: Record<SchemaFile, string> = {
  'routine.schema.json': 'routine.ts',
  'symbol.schema.json': 'symbol.ts',
  'routine-patch.schema.json': 'routine-patch.ts',
};

const BANNER = `// Generated from packages/schema/SCHEMA by src/codegen.ts. Do not edit by hand.
// Regenerate with: pnpm --filter @picto/schema generate`;

const byId = new Map<string, string>(
  Object.values(schemas).map((schema) => [schema.$id, JSON.stringify(schema)]),
);

/**
 * Cross-schema `$ref`s (the patch schema points at routine `$defs`) resolve from the
 * local files only. No network access during generation.
 */
const localResolver = {
  order: 1,
  canRead: (file: { url: string }) => byId.has(file.url),
  read: (file: { url: string }) => {
    const text = byId.get(file.url);
    if (text === undefined) throw new Error(`Unknown schema ${file.url}`);
    return text;
  },
};

/** Renders the TypeScript types for every schema, keyed by generated file name. */
export async function generateTypes(): Promise<Record<string, string>> {
  const prettierConfig = (await resolveConfig(GENERATED_DIR + 'x.ts')) ?? {};
  const out: Record<string, string> = {};
  for (const [file, schema] of Object.entries(schemas) as [SchemaFile, JSONSchema][]) {
    const code = await compile(structuredClone(schema), schema.title ?? file, {
      bannerComment: BANNER.replace('SCHEMA', file),
      format: false,
      unknownAny: true,
      // Small bounds become tuples (exactly 3 candidates); larger ones stay plain arrays.
      maxItems: 3,
      strictIndexSignatures: true,
      additionalProperties: false,
      $refOptions: { resolve: { http: false, file: false, local: localResolver } },
    });
    out[generatedFiles[file]] = await format(code, { ...prettierConfig, parser: 'typescript' });
  }
  return out;
}
