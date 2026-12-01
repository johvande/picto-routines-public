import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { vocabularyFromConceptList, type ConceptVocabulary } from '../vocabulary.js';

/** The MVP concept list shared with evals and imports (PIC-03, S-05). Test use only. */
export const MVP_CONCEPTS_FILE = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  'evals',
  'concepts',
  'mvp-concepts.json',
);

export async function loadMvpVocabulary(): Promise<ConceptVocabulary> {
  return vocabularyFromConceptList(JSON.parse(await readFile(MVP_CONCEPTS_FILE, 'utf8')));
}
