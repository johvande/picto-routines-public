// Writes src/generated/*.ts from the JSON Schemas. Run: pnpm --filter @picto/schema generate
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GENERATED_DIR, generateTypes } from '../src/codegen.js';

const files = await generateTypes();
await mkdir(GENERATED_DIR, { recursive: true });
for (const [name, code] of Object.entries(files)) {
  await writeFile(join(GENERATED_DIR, name), code, 'utf8');
  console.log(`generated src/generated/${name}`);
}
