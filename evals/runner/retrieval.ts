// Retrieval eval (S-09 seed set; S-31 replaces it with the reviewed set and a CI gate).
// Runs every case of evals/retrieval/<locale>/cases.jsonl through hybrid retrieval on the
// symbol set the test profile enables, imported in memory, and reports metrics only.
// There are no pass/fail thresholds yet: Johan signs those off (QA-02, open question S09-4).
// The fake embedder is the default; the real embeddings server is used only with
// `--embedder self-hosted`. Case labels are written by us, never user data (PRV-06).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  buildKeywordIndex,
  buildVectorIndex,
  createRetriever,
  embedderFromEnv,
  loadRetrievalConfig,
  openVectorIndex,
  type EmbeddingProvider,
  type RetrievalConfig,
} from '@picto/retrieval';
import { createFakeEmbedder, profileCorpus } from '@picto/retrieval/testing';
import { MemorySymbolEmbeddingStore } from '@picto/symbols';
import type { EmbedderChoice } from './args';

export const RETRIEVAL_CASES_DIR = join(import.meta.dirname, '..', 'retrieval');

export interface RetrievalCase {
  id: string;
  label: string;
  /** Any of these concepts counts as a hit; a symbol is accepted when it maps to one. */
  expected: { conceptIds: string[] };
  tags: string[];
}

export interface CaseResult {
  id: string;
  top1: boolean;
  top3: boolean;
  /** Confidence reached the threshold, so the step would not ask the parent. */
  resolved: boolean;
  confidence: number;
  signal: string;
}

export interface RetrievalReport {
  suite: 'retrieval';
  locale: string;
  cases: number;
  embedder: { id: string; modelId: string };
  set: { setId: string; setVersion: string };
  config: Pick<RetrievalConfig, 'status' | 'hybrid' | 'confidenceThreshold'>;
  metrics: {
    /** First ranked symbol is an accepted symbol. */
    top1HitRate: number;
    /** An accepted symbol is among the first 3 different symbols (the 1-of-3 shortlist). */
    top3HitRate: number;
    /** Share of cases left unresolved for the parent. */
    underThreshold: number;
    /** Share resolved automatically to an accepted symbol. */
    resolvedCorrect: number;
    /** Share resolved automatically to a wrong symbol. */
    resolvedWrong: number;
  };
  /** The case counts behind the metrics (shares are rounded to 4 decimals). */
  counts: {
    top1: number;
    top3: number;
    underThreshold: number;
    resolvedCorrect: number;
    resolvedWrong: number;
  };
  signals: Record<string, number>;
  results: CaseResult[];
  /**
   * Steps with no matching picto in the set (`no-picto.jsonl`, QA1-6). Each must stay under
   * the threshold; `resolved` lists the IDs that did not.
   */
  noPicto: { cases: number; resolved: string[] };
}

/** A step with no matching concept in the set: it must stay unresolved. */
export interface NoPictoCase {
  id: string;
  label: string;
}

const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === 'string');

function parseCase(line: string, where: string): RetrievalCase {
  const raw = JSON.parse(line) as Record<string, unknown>;
  const expected = raw['expected'] as { conceptIds?: unknown } | undefined;
  if (
    typeof raw['id'] !== 'string' ||
    typeof raw['label'] !== 'string' ||
    !isStrings(expected?.conceptIds) ||
    expected.conceptIds.length === 0 ||
    !isStrings(raw['tags'])
  ) {
    throw new Error(`${where}: needs id, label, expected.conceptIds and tags`);
  }
  return {
    id: raw['id'],
    label: raw['label'],
    expected: { conceptIds: expected.conceptIds },
    tags: raw['tags'],
  };
}

export async function loadRetrievalCases(locale: string): Promise<RetrievalCase[]> {
  let text: string;
  try {
    text = await readFile(join(RETRIEVAL_CASES_DIR, locale, 'cases.jsonl'), 'utf8');
  } catch {
    throw new Error(`No retrieval cases for locale ${locale}`);
  }
  return text
    .split('\n')
    .map((line, i) => ({ line: line.trim(), where: `${locale}/cases.jsonl line ${i + 1}` }))
    .filter(({ line }) => line !== '')
    .map(({ line, where }) => parseCase(line, where));
}

/** The locale's steps without a matching picto (QA1-6). */
export async function loadNoPictoCases(locale: string): Promise<NoPictoCase[]> {
  const text = await readFile(join(RETRIEVAL_CASES_DIR, locale, 'no-picto.jsonl'), 'utf8');
  return text
    .split('\n')
    .map((line, i) => ({ line: line.trim(), where: `${locale}/no-picto.jsonl line ${i + 1}` }))
    .filter(({ line }) => line !== '')
    .map(({ line, where }) => {
      const raw = JSON.parse(line) as Record<string, unknown>;
      if (typeof raw['id'] !== 'string' || typeof raw['label'] !== 'string') {
        throw new Error(`${where}: needs id and label`);
      }
      return { id: raw['id'], label: raw['label'] };
    });
}

function embedderFor(choice: EmbedderChoice): EmbeddingProvider {
  return choice === 'self-hosted' ? embedderFromEnv(process.env) : createFakeEmbedder();
}

/**
 * Hits on the first 3 different symbols of a ranked list (the 1-of-3 shortlist). A symbol
 * counts as accepted when any concept it was ranked under is expected.
 */
export function shortlistHits(
  ranked: readonly { conceptId: string; symbol: { symbolId: string } }[],
  accepted: ReadonlySet<string>,
): { top1: boolean; top3: boolean } {
  const conceptsOf = new Map<string, string[]>();
  for (const r of ranked) {
    conceptsOf.set(r.symbol.symbolId, [...(conceptsOf.get(r.symbol.symbolId) ?? []), r.conceptId]);
  }
  const hits = [...conceptsOf.values()]
    .slice(0, 3)
    .map((concepts) => concepts.some((id) => accepted.has(id)));
  return { top1: hits[0] ?? false, top3: hits.some(Boolean) };
}

const share = (n: number, total: number) => (total === 0 ? 0 : Math.round((n / total) * 1e4) / 1e4);

export async function runRetrievalEval(options: {
  locale: string;
  embedder: EmbedderChoice;
}): Promise<RetrievalReport> {
  const cases = await loadRetrievalCases(options.locale);
  const config = await loadRetrievalConfig();
  const { repo, set } = await profileCorpus('test');
  const embedder = embedderFor(options.embedder);
  const store = new MemorySymbolEmbeddingStore();
  const args = { source: repo, store, embedder, set, config };
  await buildVectorIndex({ ...args, locales: [options.locale] });
  const retriever = createRetriever({
    set,
    keyword: await buildKeywordIndex(repo, set),
    vectors: await openVectorIndex(args),
    config,
  });

  const ctx = {
    childId: '00000000-0000-4000-8000-000000000000',
    accountId: '00000000-0000-4000-8000-000000000000',
    setId: set.setId,
  };
  const results: CaseResult[] = [];
  for (const c of cases) {
    const accepted = new Set(c.expected.conceptIds);
    const ranked = await retriever.rank({ label: c.label, locale: options.locale });
    const result = await retriever.match({ label: c.label, locale: options.locale }, ctx);
    results.push({
      id: c.id,
      ...shortlistHits(ranked, accepted),
      resolved: result.symbol.kind === 'set',
      confidence: result.match.confidence,
      signal: result.signal,
    });
  }

  const noPictoCases = await loadNoPictoCases(options.locale);
  const noPictoResolved: string[] = [];
  for (const c of noPictoCases) {
    const result = await retriever.match({ label: c.label, locale: options.locale }, ctx);
    if (result.symbol.kind === 'set') noPictoResolved.push(c.id);
  }

  const count = (p: (r: CaseResult) => boolean) => results.filter(p).length;
  const signals: Record<string, number> = {};
  for (const r of results) signals[r.signal] = (signals[r.signal] ?? 0) + 1;
  const counts = {
    top1: count((r) => r.top1),
    top3: count((r) => r.top3),
    underThreshold: count((r) => !r.resolved),
    resolvedCorrect: count((r) => r.resolved && r.top1),
    resolvedWrong: count((r) => r.resolved && !r.top1),
  };
  const total = results.length;
  return {
    suite: 'retrieval',
    locale: options.locale,
    cases: results.length,
    embedder: { id: embedder.id, modelId: embedder.modelId() },
    set,
    config: {
      status: config.status,
      hybrid: config.hybrid,
      confidenceThreshold: config.confidenceThreshold,
    },
    metrics: {
      top1HitRate: share(counts.top1, total),
      top3HitRate: share(counts.top3, total),
      underThreshold: share(counts.underThreshold, total),
      resolvedCorrect: share(counts.resolvedCorrect, total),
      resolvedWrong: share(counts.resolvedWrong, total),
    },
    counts,
    signals,
    results,
    noPicto: { cases: noPictoCases.length, resolved: noPictoResolved },
  };
}

const percent = (x: number) => `${(x * 100).toFixed(1)}%`;

export function formatRetrievalReport(report: RetrievalReport): string {
  const m = report.metrics;
  const lines = [
    `Retrieval eval, ${report.locale}: ${report.cases} cases`,
    `Embedder: ${report.embedder.id} (${report.embedder.modelId}); set ${report.set.setId} ${report.set.setVersion}`,
    `Config (${report.config.status}): keyword ${report.config.hybrid.keywordWeight}, vector ${report.config.hybrid.vectorWeight}, threshold ${report.config.confidenceThreshold}`,
    '',
    `top-1 hit rate      ${percent(m.top1HitRate)}`,
    `top-3 hit rate      ${percent(m.top3HitRate)}`,
    `under threshold     ${percent(m.underThreshold)}`,
    `resolved correct    ${percent(m.resolvedCorrect)}`,
    `resolved wrong      ${percent(m.resolvedWrong)}`,
    `no-picto steps resolved ${report.noPicto.resolved.length} of ${report.noPicto.cases}${
      report.noPicto.resolved.length > 0 ? ` (${report.noPicto.resolved.join(', ')})` : ''
    }`,
    `signals             ${Object.entries(report.signals)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${k} ${v}`)
      .join(', ')}`,
    '',
    `Misses (not in top 3): ${
      report.results
        .filter((r) => !r.top3)
        .map((r) => r.id)
        .join(', ') || 'none'
    }`,
    '',
    'Report only: no pass/fail thresholds until Johan signs them off (S-31, open question S09-4).',
  ];
  const { hybrid, confidenceThreshold } = report.config;
  if (hybrid.vectorWeight < confidenceThreshold) {
    // Similarity is at most 1, so without a keyword hit the score is at most vectorWeight.
    lines.push(
      `Note: a vector-only hit scores at most ${hybrid.vectorWeight}, under the threshold ${confidenceThreshold}: it can never resolve and always stays unresolved with 3 candidates (open question S09-3).`,
    );
  }
  if (report.embedder.id === 'fake') {
    lines.push('Fake embedder: these numbers say nothing about a real embedding model.');
  }
  return lines.join('\n');
}
