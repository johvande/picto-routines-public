import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  validateRoutine,
  validateRoutinePatch,
  validateSymbol,
  type ValidationResult,
} from './validate.js';

const PACKAGE_DIR = fileURLToPath(new URL('../', import.meta.url));

/** Fixture kind by file suffix, as in the starter pack. */
const validators: Record<string, (data: unknown) => ValidationResult<unknown>> = {
  '.routine.json': validateRoutine,
  '.symbol.json': validateSymbol,
  '.patch.json': validateRoutinePatch,
};

export type FixtureGroup = 'examples' | 'invalid';

export interface FixtureResult {
  group: FixtureGroup;
  file: string;
  /** True when examples validate and invalid fixtures are rejected. */
  passed: boolean;
  result: ValidationResult<unknown>;
}

function validatorFor(file: string): (data: unknown) => ValidationResult<unknown> {
  const entry = Object.entries(validators).find(([suffix]) => file.endsWith(suffix));
  if (!entry)
    throw new Error(
      `${file}: unknown fixture kind (expected ${Object.keys(validators).join(', ')})`,
    );
  return entry[1];
}

async function listJson(group: FixtureGroup): Promise<string[]> {
  const files = await readdir(PACKAGE_DIR + group);
  return files.filter((f) => f.endsWith('.json')).sort();
}

/** Validates every example (must pass) and every invalid fixture (must be rejected). */
export async function checkFixtures(): Promise<FixtureResult[]> {
  const results: FixtureResult[] = [];
  for (const group of ['examples', 'invalid'] as const) {
    for (const file of await listJson(group)) {
      const data: unknown = JSON.parse(await readFile(`${PACKAGE_DIR}${group}/${file}`, 'utf8'));
      const result = validatorFor(file)(data);
      results.push({ group, file, result, passed: result.ok === (group === 'examples') });
    }
  }
  return results;
}
