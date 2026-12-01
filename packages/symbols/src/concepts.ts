import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConceptId, PartOfDay } from '@picto/schema';

// The concept layer (PIC-03): stable, language-neutral IDs with labels per locale.
// The MVP list lives in evals/concepts/mvp-concepts.json so evals and imports share it.

export const MVP_CONCEPTS_PATH = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'evals',
  'concepts',
  'mvp-concepts.json',
);

const CONCEPT_ID = /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$/;
const LOCALE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const PARTS_OF_DAY: readonly PartOfDay[] = [
  'morning',
  'midday',
  'afternoon',
  'evening',
  'night',
  'any',
];

export type ReviewStatus = 'draft' | 'reviewed';

export interface ConceptLabel {
  label: string;
  synonyms: string[];
  reviewStatus: ReviewStatus;
}

export interface ConceptListEntry {
  id: ConceptId;
  /** First segment of the concept ID, for example `hygiene`. */
  category: string;
  partOfDay: PartOfDay[];
  deprecated: boolean;
  replacedBy?: ConceptId;
  /** Keyed by BCP 47 tag, for example `nl-BE`. */
  labels: Record<string, ConceptLabel>;
}

export class ConceptListError extends Error {
  override name = 'ConceptListError';
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === 'string');

const isReviewStatus = (v: unknown): v is ReviewStatus => v === 'draft' || v === 'reviewed';

function parseLabel(
  id: string,
  locale: string,
  raw: unknown,
  defaultStatus: ReviewStatus,
): ConceptLabel {
  if (!isObject(raw) || typeof raw['label'] !== 'string' || raw['label'].trim() === '') {
    throw new ConceptListError(`${id}: label for ${locale} is missing`);
  }
  const synonyms = raw['synonyms'] ?? [];
  if (!isStringArray(synonyms))
    throw new ConceptListError(`${id}: synonyms for ${locale} must be strings`);
  const reviewStatus = raw['reviewStatus'] ?? defaultStatus;
  if (!isReviewStatus(reviewStatus)) {
    throw new ConceptListError(`${id}: invalid reviewStatus for ${locale}`);
  }
  return {
    label: raw['label'].normalize('NFC'),
    synonyms: synonyms.map((s) => s.normalize('NFC')),
    reviewStatus,
  };
}

function parseEntry(raw: unknown, index: number, defaultStatus: ReviewStatus): ConceptListEntry {
  if (!isObject(raw)) throw new ConceptListError(`concept ${index} is not an object`);
  const id = raw['id'];
  if (typeof id !== 'string' || !CONCEPT_ID.test(id)) {
    throw new ConceptListError(`concept ${index}: invalid concept ID`);
  }
  const partOfDay = raw['partOfDay'] ?? [];
  if (!isStringArray(partOfDay) || !partOfDay.every((p) => PARTS_OF_DAY.includes(p as PartOfDay))) {
    throw new ConceptListError(`${id}: invalid partOfDay`);
  }
  const rawLabels = raw['labels'];
  if (!isObject(rawLabels) || Object.keys(rawLabels).length === 0) {
    throw new ConceptListError(`${id}: no labels`);
  }
  const labels: Record<string, ConceptLabel> = {};
  for (const [locale, value] of Object.entries(rawLabels)) {
    if (!LOCALE.test(locale)) throw new ConceptListError(`${id}: invalid locale ${locale}`);
    labels[locale] = parseLabel(id, locale, value, defaultStatus);
  }
  const replacedBy = raw['replacedBy'];
  if (
    replacedBy !== undefined &&
    (typeof replacedBy !== 'string' || !CONCEPT_ID.test(replacedBy))
  ) {
    throw new ConceptListError(`${id}: invalid replacedBy`);
  }
  return {
    id,
    category: id.split('.')[0] ?? id,
    partOfDay: partOfDay as PartOfDay[],
    deprecated: raw['deprecated'] === true,
    ...(replacedBy === undefined ? {} : { replacedBy }),
    labels,
  };
}

/** Validates a concept list document (boundary: file input). Throws ConceptListError. */
export function loadConceptList(data: unknown): ConceptListEntry[] {
  if (!isObject(data) || !Array.isArray(data['concepts'])) {
    throw new ConceptListError('concept list must have a concepts array');
  }
  const defaultStatus = data['reviewStatus'] ?? 'draft';
  if (!isReviewStatus(defaultStatus)) throw new ConceptListError('invalid document reviewStatus');
  const entries = data['concepts'].map((raw, i) => parseEntry(raw, i, defaultStatus));
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.id)) throw new ConceptListError(`duplicate concept ID ${e.id}`);
    seen.add(e.id);
  }
  for (const e of entries) {
    if (e.replacedBy !== undefined && !seen.has(e.replacedBy)) {
      throw new ConceptListError(`${e.id}: replacedBy points to an unknown concept`);
    }
  }
  return entries;
}

export async function readConceptList(path: string): Promise<ConceptListEntry[]> {
  return loadConceptList(JSON.parse(await readFile(path, 'utf8')));
}

export function readMvpConcepts(): Promise<ConceptListEntry[]> {
  return readConceptList(MVP_CONCEPTS_PATH);
}
