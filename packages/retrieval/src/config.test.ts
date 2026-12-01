import { describe, expect, it } from 'vitest';
import { RetrievalConfigError, loadRetrievalConfig, parseRetrievalConfig } from './config.js';

const valid = {
  $comment: 'x',
  status: 'placeholder',
  hybrid: { keywordWeight: 0.6, vectorWeight: 0.4 },
  confidenceThreshold: 0.7,
  candidatePool: 20,
  embedding: { queryPrefix: '', documentPrefix: '' },
};

describe('retrieval config', () => {
  it('loads config/retrieval.json, marked as placeholder values', async () => {
    const config = await loadRetrievalConfig();
    expect(config.status).toBe('placeholder');
    expect(config.hybrid.keywordWeight + config.hybrid.vectorWeight).toBeCloseTo(1, 9);
    expect(config.confidenceThreshold).toBeGreaterThan(0);
    expect(config.confidenceThreshold).toBeLessThan(1);
    expect(config.candidatePool).toBeGreaterThanOrEqual(3);
  });

  it('parses a valid config', () => {
    expect(parseRetrievalConfig(valid)).toEqual({
      status: 'placeholder',
      hybrid: { keywordWeight: 0.6, vectorWeight: 0.4 },
      confidenceThreshold: 0.7,
      candidatePool: 20,
      embedding: { queryPrefix: '', documentPrefix: '' },
    });
  });

  it.each([
    ['weights that do not sum to 1', { hybrid: { keywordWeight: 0.6, vectorWeight: 0.6 } }],
    ['a negative weight', { hybrid: { keywordWeight: 1.2, vectorWeight: -0.2 } }],
    ['a threshold above 1', { confidenceThreshold: 1.5 }],
    ['a threshold below 0', { confidenceThreshold: -0.1 }],
    ['a candidate pool under 3', { candidatePool: 2 }],
    ['a non-integer candidate pool', { candidatePool: 3.5 }],
    ['a non-string prefix', { embedding: { queryPrefix: 1, documentPrefix: '' } }],
    ['an unknown status', { status: 'signed-off-maybe' }],
    ['an unknown key', { extra: true }],
    [
      'a model ID (it belongs in PICTO_EMBEDDINGS_MODEL)',
      { embedding: { ...valid.embedding, model: 'x' } },
    ],
  ])('refuses %s', (_name, over) => {
    expect(() => parseRetrievalConfig({ ...valid, ...over })).toThrow(RetrievalConfigError);
  });

  it('accepts signed-off as a status for later', () => {
    expect(parseRetrievalConfig({ ...valid, status: 'signed-off' }).status).toBe('signed-off');
  });
});
