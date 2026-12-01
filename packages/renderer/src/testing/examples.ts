// Test helper: validated routines from packages/schema/examples.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { validateRoutine, type Routine } from '@picto/schema';

export const EXAMPLES_DIR = fileURLToPath(new URL('../../../schema/examples/', import.meta.url));

/**
 * `layout` without its pinned `templateVersion`, so the current template version renders.
 * The schema examples pin 1.0.0.
 */
export function unpinned(layout: Routine['layout']): Routine['layout'] {
  const copy = { ...layout };
  delete copy.templateVersion;
  return copy;
}

export async function loadExample(name: string): Promise<Routine> {
  const data: unknown = JSON.parse(await readFile(`${EXAMPLES_DIR}${name}`, 'utf8'));
  const result = validateRoutine(data);
  if (!result.ok) throw new Error(`${name}: invalid routine`);
  return result.value;
}
