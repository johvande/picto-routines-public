import { readMvpConcepts } from '@picto/symbols';
import { describe, expect, it } from 'vitest';
import { EVAL_NOT_IMPLEMENTED, parseEvalArgs } from './args';
import {
  formatRetrievalReport,
  loadNoPictoCases,
  loadRetrievalCases,
  runRetrievalEval,
  shortlistHits,
} from './retrieval';

describe('retrieval seed set (nl-BE)', () => {
  it('has 30 cases with unique IDs, labels and live MVP concept IDs', async () => {
    const cases = await loadRetrievalCases('nl-BE');
    expect(cases).toHaveLength(30);
    expect(new Set(cases.map((c) => c.id)).size).toBe(30);
    const live = new Set((await readMvpConcepts()).filter((c) => !c.deprecated).map((c) => c.id));
    for (const c of cases) {
      expect(c.label.trim()).not.toBe('');
      for (const id of c.expected.conceptIds) expect(live.has(id), `${c.id}: ${id}`).toBe(true);
    }
  });

  it('covers synonyms and free phrasing, not only exact labels', async () => {
    const tags = (await loadRetrievalCases('nl-BE')).flatMap((c) => c.tags);
    expect(tags.filter((t) => t === 'synonym').length).toBeGreaterThanOrEqual(5);
    expect(tags.filter((t) => t === 'free-phrasing').length).toBeGreaterThanOrEqual(10);
  });

  // QA1-6: steps with no matching picto in the set. The threshold exists for these: each must
  // stay unresolved, so the parent picks instead of getting a wrong picto.
  it('has 10 steps without a matching picto, with unique IDs and labels', async () => {
    const cases = await loadNoPictoCases('nl-BE');
    expect(cases).toHaveLength(10);
    expect(new Set(cases.map((c) => c.id)).size).toBe(10);
    expect(new Set(cases.map((c) => c.label)).size).toBe(10);
  });

  it('refuses a locale without a case file', async () => {
    await expect(loadRetrievalCases('xx-XX')).rejects.toThrow(/No retrieval cases/);
  });
});

describe('shortlistHits', () => {
  const sym = (symbolId: string) => ({
    kind: 'set' as const,
    setId: 's',
    setVersion: '1',
    symbolId,
  });
  it('accepts a symbol when any of its ranked concepts is expected', () => {
    const ranked = [
      { conceptId: 'meal.fruit', symbol: sym('apple') },
      { conceptId: 'meal.snack', symbol: sym('apple') },
      { conceptId: 'meal.soup', symbol: sym('soup') },
      { conceptId: 'meal.drink', symbol: sym('cup') },
      { conceptId: 'meal.tea', symbol: sym('tea') },
    ];
    expect(shortlistHits(ranked, new Set(['meal.snack']))).toEqual({ top1: true, top3: true });
    expect(shortlistHits(ranked, new Set(['meal.drink']))).toEqual({ top1: false, top3: true });
    expect(shortlistHits(ranked, new Set(['meal.tea']))).toEqual({ top1: false, top3: false });
    expect(shortlistHits([], new Set(['meal.tea']))).toEqual({ top1: false, top3: false });
  });
});

describe('runRetrievalEval with the fake embedder', () => {
  it('reports top-1, top-3 and the share under the threshold, without a pass or fail', async () => {
    const report = await runRetrievalEval({ locale: 'nl-BE', embedder: 'fake' });
    expect(report.cases).toBe(30);
    expect(report.embedder).toEqual({ id: 'fake', modelId: 'fake-trigram-64' });
    expect(report.config.status).toBe('placeholder');
    for (const value of Object.values(report.metrics)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    expect(report.metrics.top3HitRate).toBeGreaterThanOrEqual(report.metrics.top1HitRate);
    // Raw counts, not rounded shares: every case is under the threshold or resolved.
    const { counts } = report;
    expect(counts.resolvedCorrect + counts.resolvedWrong).toBe(
      report.cases - counts.underThreshold,
    );
    expect(counts.top3).toBeGreaterThanOrEqual(counts.top1);
    expect(counts.top1).toBe(report.results.filter((r) => r.top1).length);
    expect(report.metrics.underThreshold).toBe(
      Math.round((counts.underThreshold / report.cases) * 1e4) / 1e4,
    );
    // Exact labels resolve to their concept.
    expect(report.results.find((r) => r.id === 'ret-nl-001')).toMatchObject({
      top1: true,
      resolved: true,
    });
    expect(report).not.toHaveProperty('passed');
    expect(formatRetrievalReport(report)).toMatch(/top-1 hit rate/);
    expect(formatRetrievalReport(report)).toMatch(/no pass\/fail thresholds/i);
  });

  it('notes when a vector-only hit can never resolve under the configured weights', async () => {
    const report = await runRetrievalEval({ locale: 'nl-BE', embedder: 'fake' });
    expect(report.config.hybrid.vectorWeight).toBe(0.4);
    expect(report.config.confidenceThreshold).toBe(0.6);
    expect(formatRetrievalReport(report)).toMatch(
      /vector-only hit scores at most 0\.4, under the threshold 0\.6: it can never resolve/,
    );
    const reachable = {
      ...report,
      config: { ...report.config, hybrid: { keywordWeight: 0.3, vectorWeight: 0.7 } },
    };
    expect(formatRetrievalReport(reachable)).not.toMatch(/vector-only/);
  });

  it('resolves no step that has no matching picto (QA1-6, threshold 0.6)', async () => {
    const report = await runRetrievalEval({ locale: 'nl-BE', embedder: 'fake' });
    expect(report.noPicto.cases).toBe(10);
    expect(report.noPicto.resolved).toEqual([]);
    expect(formatRetrievalReport(report)).toMatch(/no-picto steps resolved\s+0 of 10/);
  });

  it('gives the same report on a rerun', async () => {
    const a = await runRetrievalEval({ locale: 'nl-BE', embedder: 'fake' });
    const b = await runRetrievalEval({ locale: 'nl-BE', embedder: 'fake' });
    expect(a).toEqual(b);
  });
});

describe('eval CLI arguments', () => {
  it('runs the retrieval suite with the fake embedder and nl-BE by default', () => {
    expect(parseEvalArgs(['--suite', 'retrieval'])).toEqual({
      kind: 'retrieval',
      locale: 'nl-BE',
      embedder: 'fake',
      report: undefined,
    });
  });

  it('uses the real embeddings server only when asked', () => {
    expect(
      parseEvalArgs(['--suite', 'retrieval', '--embedder', 'self-hosted', '--locale', 'nl-BE']),
    ).toMatchObject({ kind: 'retrieval', embedder: 'self-hosted' });
    expect(parseEvalArgs(['--suite', 'retrieval', '--report', 'out.json'])).toMatchObject({
      report: 'out.json',
    });
  });

  it('keeps the S-31 message for every other suite and for no suite', () => {
    for (const argv of [
      [],
      ['--suite', 'llm', '--locale', 'nl-BE'],
      ['--suite', 'stt'],
      ['--all'],
    ]) {
      expect(parseEvalArgs(argv)).toEqual({ kind: 'not-implemented' });
    }
    expect(EVAL_NOT_IMPLEMENTED).toBe('eval: not implemented yet (story S-31)');
  });

  it('ignores a leading -- from pnpm', () => {
    expect(parseEvalArgs(['--', '--suite', 'retrieval'])).toMatchObject({ kind: 'retrieval' });
  });

  it('refuses unknown options and embedders', () => {
    expect(() => parseEvalArgs(['--suite', 'retrieval', '--embedder', 'openai'])).toThrow(
      /embedder/,
    );
    expect(() => parseEvalArgs(['--suite', 'retrieval', '--threshold', '0.5'])).toThrow(
      /Unknown option/,
    );
    expect(() => parseEvalArgs(['--suite', 'retrieval', '--locale'])).toThrow(/needs a value/);
  });
});
