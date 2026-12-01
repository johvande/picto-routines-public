// Error messages carry codes and HTTP statuses only: never audio, transcript text or response
// bodies, so they are safe to log (CLAUDE.md section 9).

/** `refused`: the host check failed before anything was sent (no audio left the process). */
export type SttProviderErrorCode =
  'unavailable' | 'timeout' | 'http-error' | 'bad-response' | 'refused';

/** One STT call failed. */
export class SttProviderError extends Error {
  readonly code: SttProviderErrorCode;
  readonly status: number | undefined;

  constructor(code: SttProviderErrorCode, options: { status?: number; cause?: unknown } = {}) {
    const status = options.status === undefined ? '' : ` (HTTP ${options.status})`;
    super(`STT provider failed: ${code}${status}`, { cause: options.cause });
    this.name = 'SttProviderError';
    this.code = code;
    this.status = options.status;
  }
}

/** The STT adapter settings are invalid. Thrown when the adapter is created, never per call. */
export class SttConfigError extends Error {
  constructor(problem: string) {
    super(`Invalid STT config: ${problem}`);
    this.name = 'SttConfigError';
  }
}
