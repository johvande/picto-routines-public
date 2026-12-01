// Symbol embeddings (S-09, PIC-05): one build per set version and locale, holding the
// embedding model ID, an index version and the vector dimension, plus one vector per
// symbol. Every vector row carries its build's model ID and index version, so a model
// change means a rebuild, never a mix. PgSymbolEmbeddingStore is the real store; the
// in-memory fake below keeps unit tests free of a database.

export interface EmbeddingBuild {
  setId: string;
  setVersion: string;
  /** Registry default locale of the language the vectors were built for, for example `nl-BE`. */
  locale: string;
  modelId: string;
  /** Changes whenever the vectors would change (model, recipe, prefixes, documents). */
  indexVersion: string;
  /** Vector length; taken from the model's output at build time, never fixed in code. */
  dimensions: number;
  symbolCount: number;
  builtAt: Date;
}

export type EmbeddingBuildInput = Omit<EmbeddingBuild, 'symbolCount'>;

export interface SymbolVector {
  symbolId: string;
  embedding: number[];
}

export interface NearestQuery {
  setId: string;
  setVersion: string;
  locale: string;
  modelId: string;
  indexVersion: string;
  vector: number[];
  limit: number;
  /** Only these symbols, when given. */
  symbolIds?: string[];
}

export interface NearestSymbol {
  symbolId: string;
  /** Cosine similarity, -1 to 1. */
  similarity: number;
}

export interface SymbolEmbeddingStore {
  findBuild(setId: string, setVersion: string, locale: string): Promise<EmbeddingBuild | undefined>;
  /**
   * Replaces the build and all vectors of one set version and locale, atomically. On any
   * error the previous build stays as it was.
   */
  replaceBuild(build: EmbeddingBuildInput, vectors: SymbolVector[]): Promise<void>;
  /**
   * Symbols of the matching build by cosine similarity, highest first, ties by symbol ID.
   * Empty when no build has this model ID and index version.
   */
  nearest(query: NearestQuery): Promise<NearestSymbol[]>;
}

/** Invalid build or vector input. Messages carry no vector values. */
export class EmbeddingStoreError extends Error {
  override name = 'EmbeddingStoreError';
}

export const isUsableVector = (v: readonly number[]) =>
  v.length > 0 && v.every((x) => Number.isFinite(x)) && v.some((x) => x !== 0);

export function checkBuild(build: EmbeddingBuildInput, vectors: SymbolVector[]): void {
  if (!build.modelId) throw new EmbeddingStoreError('A build needs a model ID');
  if (!build.indexVersion) throw new EmbeddingStoreError('A build needs an index version');
  if (!build.locale) throw new EmbeddingStoreError('A build needs a locale');
  if (!Number.isInteger(build.dimensions) || build.dimensions < 1) {
    throw new EmbeddingStoreError('Build dimensions must be a positive integer');
  }
  const seen = new Set<string>();
  for (const { symbolId, embedding } of vectors) {
    if (seen.has(symbolId)) throw new EmbeddingStoreError('A symbol has two vectors in one build');
    seen.add(symbolId);
    if (embedding.length !== build.dimensions) {
      throw new EmbeddingStoreError('A vector does not have the build dimensions');
    }
    if (!isUsableVector(embedding)) {
      throw new EmbeddingStoreError('A vector is zero or has a non-finite value');
    }
  }
}

export function checkQuery(query: NearestQuery, dimensions: number | undefined): void {
  if (!Number.isInteger(query.limit) || query.limit < 1) {
    throw new RangeError('limit must be a positive integer');
  }
  if (!isUsableVector(query.vector)) {
    throw new EmbeddingStoreError('The query vector is zero or has a non-finite value');
  }
  if (dimensions !== undefined && query.vector.length !== dimensions) {
    throw new EmbeddingStoreError('The query vector does not have the build dimensions');
  }
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const key = (setId: string, setVersion: string, locale: string) =>
  JSON.stringify([setId, setVersion, locale]);

interface StoredBuild {
  build: EmbeddingBuild;
  /** Stored as float4 values, like pgvector. */
  vectors: { symbolId: string; embedding: number[]; norm: number }[];
}

export class MemorySymbolEmbeddingStore implements SymbolEmbeddingStore {
  private readonly builds = new Map<string, StoredBuild>();

  async findBuild(setId: string, setVersion: string, locale: string) {
    const stored = this.builds.get(key(setId, setVersion, locale));
    return stored ? { ...stored.build, builtAt: new Date(stored.build.builtAt) } : undefined;
  }

  async replaceBuild(build: EmbeddingBuildInput, vectors: SymbolVector[]) {
    checkBuild(build, vectors);
    this.builds.set(key(build.setId, build.setVersion, build.locale), {
      build: { ...build, builtAt: new Date(build.builtAt), symbolCount: vectors.length },
      vectors: vectors.map(({ symbolId, embedding }) => {
        const stored = embedding.map((x) => Math.fround(x));
        return { symbolId, embedding: stored, norm: Math.hypot(...stored) };
      }),
    });
  }

  async nearest(query: NearestQuery) {
    const stored = this.builds.get(key(query.setId, query.setVersion, query.locale));
    const match =
      stored?.build.modelId === query.modelId && stored.build.indexVersion === query.indexVersion;
    checkQuery(query, match ? stored.build.dimensions : undefined);
    if (!match) return [];
    const q = query.vector.map((x) => Math.fround(x));
    const qNorm = Math.hypot(...q);
    const only = query.symbolIds ? new Set(query.symbolIds) : undefined;
    return stored.vectors
      .filter(({ symbolId }) => !only || only.has(symbolId))
      .map(({ symbolId, embedding, norm }) => ({
        symbolId,
        similarity: embedding.reduce((s, x, i) => s + x * (q[i] ?? 0), 0) / (norm * qNorm),
      }))
      .sort((a, b) => b.similarity - a.similarity || byCodeUnit(a.symbolId, b.symbolId))
      .slice(0, query.limit);
  }
}
