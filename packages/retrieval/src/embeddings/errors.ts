// Error messages carry codes, variable names and HTTP statuses only: never labels, input
// text, base URLs or response bodies, so they are safe to log (CLAUDE.md section 9).

/** The embedding setup is missing or refused. Thrown at creation, or on first use for the model. */
export class EmbeddingConfigError extends Error {
  override name = 'EmbeddingConfigError';
}

/**
 * `endpoint-refused`: the host name resolved to an address that is not loopback or private.
 * `unavailable`: the name did not resolve (or resolved to nothing), the connection failed, or
 * the caller aborted. `timeout`: the request took longer than `timeoutMs`.
 */
export type EmbeddingErrorCode =
  'endpoint-refused' | 'unavailable' | 'timeout' | 'http-error' | 'bad-response';

/** One call to the embedding server failed. */
export class EmbeddingProviderError extends Error {
  override name = 'EmbeddingProviderError';
  readonly code: EmbeddingErrorCode;
  readonly status: number | undefined;

  constructor(code: EmbeddingErrorCode, options: { status?: number; cause?: unknown } = {}) {
    const status = options.status === undefined ? '' : ` (HTTP ${options.status})`;
    super(`Embedding server failed: ${code}${status}`, { cause: options.cause });
    this.code = code;
    this.status = options.status;
  }
}
