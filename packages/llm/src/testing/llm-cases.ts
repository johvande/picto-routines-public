import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Reads the LLM eval cases (docs/evals.md section 2) for tests. The S-31 runner owns scoring.

export interface LlmEvalCase {
  id: string;
  input: string;
  expected: { steps: { conceptId: string }[]; partOfDay: string };
  tags: string[];
}

export const LLM_CASES_DIR = join(import.meta.dirname, '..', '..', '..', '..', 'evals', 'llm');

export async function readLlmCase(locale: string, id: string): Promise<LlmEvalCase> {
  const text = await readFile(join(LLM_CASES_DIR, locale, 'cases.jsonl'), 'utf8');
  const found = text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as LlmEvalCase)
    .find((c) => c.id === id);
  if (!found) throw new Error(`LLM eval case ${locale}/${id} not found`);
  return found;
}
