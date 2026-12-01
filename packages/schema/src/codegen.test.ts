import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { GENERATED_DIR, generateTypes } from './codegen.js';

// Drift guard: the committed types must equal a fresh generation from the schemas.
// On failure, run `pnpm --filter @picto/schema generate` and commit the result.
describe('generated types', async () => {
  const fresh = await generateTypes();

  it.each(Object.keys(fresh))('src/generated/%s matches the schema', async (name) => {
    const committed = await readFile(join(GENERATED_DIR, name), 'utf8');
    expect(committed).toBe(fresh[name]);
  });
});
