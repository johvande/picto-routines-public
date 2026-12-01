import { describe, expect, it } from 'vitest';
import { createFakeEmbedder } from './fake-embedder.js';

const cosine = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);
const norm = (a: number[]) => Math.sqrt(cosine(a, a));

describe('fake embedder', () => {
  it('is deterministic across instances', async () => {
    const [a] = await createFakeEmbedder().embed(['Tanden poetsen']);
    const [b] = await createFakeEmbedder().embed(['Tanden poetsen']);
    expect(a).toEqual(b);
  });

  it('returns unit vectors of the configured dimension', async () => {
    const vectors = await createFakeEmbedder({ dimensions: 16 }).embed(['a', 'Ζώνη', '']);
    for (const v of vectors) {
      expect(v).toHaveLength(16);
      expect(norm(v)).toBeCloseTo(1, 6);
    }
  });

  it('puts strings with shared character trigrams closer than unrelated ones', async () => {
    const [query, near, far] = await createFakeEmbedder().embed([
      'tandjes poetsen',
      'tanden poetsen',
      'fietsen naar school',
    ]);
    expect(cosine(query!, near!)).toBeGreaterThan(cosine(query!, far!));
  });

  it('ignores case and NFC differences', async () => {
    const [a, b] = await createFakeEmbedder().embed(['CAFÉ', 'café']);
    expect(cosine(a!, b!)).toBeCloseTo(1, 6);
  });

  it('has a model ID that changes with the dimension, and a fixed one when given', () => {
    expect(createFakeEmbedder().modelId()).toBe('fake-trigram-64');
    expect(createFakeEmbedder({ dimensions: 8 }).modelId()).toBe('fake-trigram-8');
    expect(createFakeEmbedder({ modelId: 'x' }).modelId()).toBe('x');
    expect(createFakeEmbedder().region).toBe('eu');
  });

  it('counts its calls', async () => {
    const embedder = createFakeEmbedder();
    await embedder.embed(['a', 'b']);
    await embedder.embed(['c']);
    expect(embedder.calls).toEqual([['a', 'b'], ['c']]);
  });
});
