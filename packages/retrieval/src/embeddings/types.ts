// Embedding adapter interface (PIC-05, C6): retrieval reaches the embedding model only
// through this, so the model and its server can change without touching callers.

export interface EmbeddingProvider {
  readonly id: 'self-hosted' | 'fake';
  /** Embeddings are computed in the EU (PIC-05). There is no hosted adapter. */
  readonly region: 'eu';
  /**
   * Model ID stored with every vector and index build. Throws EmbeddingConfigError when no
   * model is configured.
   */
  modelId(): string;
  /** One vector per input text, in input order. All vectors have the same length. */
  embed(texts: readonly string[], options?: { signal?: AbortSignal }): Promise<number[][]>;
}
