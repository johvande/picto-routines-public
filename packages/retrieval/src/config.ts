import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Retrieval settings (PIC-04): hybrid weights, the confidence threshold under which a step
// stays unresolved, and the embedding prefixes. The committed values are placeholders until
// Johan signs them off from the retrieval eval (open question S09-3). The embedding model ID
// is not here: it comes from PICTO_EMBEDDINGS_MODEL (open question S09-1).

export const RETRIEVAL_CONFIG_PATH = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'config',
  'retrieval.json',
);

export interface RetrievalConfig {
  /** `placeholder` until the values are signed off. */
  status: 'placeholder' | 'signed-off';
  /** Weights of the keyword score and of the vector similarity; they sum to 1. */
  hybrid: { keywordWeight: number; vectorWeight: number };
  /** Under this hybrid score the step stays unresolved with 3 candidates. */
  confidenceThreshold: number;
  /** Candidates taken from each of keyword and vector search before re-ranking. */
  candidatePool: number;
  /** Text put before queries and documents, for models that expect it. Part of the index version. */
  embedding: { queryPrefix: string; documentPrefix: string };
}

export class RetrievalConfigError extends Error {
  override name = 'RetrievalConfigError';
  constructor(readonly problems: string[]) {
    super(`Invalid retrieval config: ${problems.join('; ')}`);
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFraction = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

function onlyKeys(value: Obj, keys: string[], path: string, problems: string[]) {
  for (const k of Object.keys(value)) {
    if (!keys.includes(k)) problems.push(`${path}${k}: unknown key`);
  }
}

export function parseRetrievalConfig(raw: unknown): RetrievalConfig {
  const problems: string[] = [];
  if (!isObj(raw)) throw new RetrievalConfigError(['must be an object']);
  onlyKeys(
    raw,
    ['$comment', 'status', 'hybrid', 'confidenceThreshold', 'candidatePool', 'embedding'],
    '',
    problems,
  );
  const { status, hybrid, confidenceThreshold, candidatePool, embedding } = raw;
  if (status !== 'placeholder' && status !== 'signed-off') {
    problems.push('status: must be "placeholder" or "signed-off"');
  }
  if (!isObj(hybrid)) {
    problems.push('hybrid: must be an object');
  } else {
    onlyKeys(hybrid, ['keywordWeight', 'vectorWeight'], 'hybrid.', problems);
    const { keywordWeight: k, vectorWeight: v } = hybrid;
    if (!isFraction(k)) problems.push('hybrid.keywordWeight: must be 0 to 1');
    if (!isFraction(v)) problems.push('hybrid.vectorWeight: must be 0 to 1');
    if (isFraction(k) && isFraction(v) && Math.abs(k + v - 1) > 1e-9) {
      problems.push('hybrid: weights must sum to 1');
    }
  }
  if (!isFraction(confidenceThreshold)) problems.push('confidenceThreshold: must be 0 to 1');
  if (!Number.isInteger(candidatePool) || (candidatePool as number) < 3) {
    problems.push('candidatePool: must be an integer of at least 3');
  }
  if (!isObj(embedding)) {
    problems.push('embedding: must be an object');
  } else {
    onlyKeys(embedding, ['queryPrefix', 'documentPrefix'], 'embedding.', problems);
    for (const k of ['queryPrefix', 'documentPrefix']) {
      if (typeof embedding[k] !== 'string') problems.push(`embedding.${k}: must be a string`);
    }
  }
  if (problems.length > 0) throw new RetrievalConfigError(problems);
  const h = hybrid as Obj;
  const e = embedding as Obj;
  return {
    status: status as RetrievalConfig['status'],
    hybrid: {
      keywordWeight: h['keywordWeight'] as number,
      vectorWeight: h['vectorWeight'] as number,
    },
    confidenceThreshold: confidenceThreshold as number,
    candidatePool: candidatePool as number,
    embedding: {
      queryPrefix: e['queryPrefix'] as string,
      documentPrefix: e['documentPrefix'] as string,
    },
  };
}

export async function loadRetrievalConfig(path = RETRIEVAL_CONFIG_PATH): Promise<RetrievalConfig> {
  return parseRetrievalConfig(JSON.parse(await readFile(path, 'utf8')) as unknown);
}
