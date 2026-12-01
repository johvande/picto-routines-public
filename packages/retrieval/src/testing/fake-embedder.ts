import type { EmbeddingProvider } from '../embeddings/types.js';

// Deterministic stand-in for the embedding model, for tests and the default eval run.
// Each text is NFC-normalised, lower-cased and split into graphemes (any script); every
// grapheme trigram (with word-boundary markers) is hashed into one of `dimensions` buckets
// with a sign, and the vector is L2-normalised. Similar spellings get similar vectors, so
// partial phrasing can be tested; it knows nothing about meaning, so eval numbers from it
// say nothing about a real model.

export interface FakeEmbedder extends EmbeddingProvider {
  /** Inputs of every embed() call, in order. */
  readonly calls: string[][];
}

export const DEFAULT_FAKE_DIMENSIONS = 64;
const BOUNDARY = '\u0002';

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

export function createFakeEmbedder(
  options: { dimensions?: number; modelId?: string } = {},
): FakeEmbedder {
  const dimensions = options.dimensions ?? DEFAULT_FAKE_DIMENSIONS;
  const modelId = options.modelId ?? `fake-trigram-${dimensions}`;
  const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });
  const calls: string[][] = [];

  const vectorFor = (text: string): number[] => {
    const graphemes = [BOUNDARY];
    for (const { segment } of segmenter.segment(text.normalize('NFC').toLowerCase())) {
      graphemes.push(segment.trim() === '' ? BOUNDARY : segment);
    }
    graphemes.push(BOUNDARY);
    const vector = new Array<number>(dimensions).fill(0);
    for (let i = 0; i + 2 < graphemes.length; i += 1) {
      const hash = fnv1a(graphemes.slice(i, i + 3).join(''));
      vector[hash % dimensions] = (vector[hash % dimensions] ?? 0) + (hash & 0x10000 ? 1 : -1);
    }
    // An input with no trigram (empty text) still gets a unit vector.
    if (!vector.some((x) => x !== 0)) vector[0] = 1;
    const norm = Math.sqrt(vector.reduce((s, x) => s + x * x, 0));
    return vector.map((x) => x / norm);
  };

  return {
    id: 'fake',
    region: 'eu',
    calls,
    modelId: () => modelId,
    async embed(texts) {
      calls.push([...texts]);
      return texts.map(vectorFor);
    },
  };
}
