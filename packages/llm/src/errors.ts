import type { SchemaIssue } from '@picto/schema';
import type { ProviderId } from './types.js';

// Error messages carry codes, provider IDs and HTTP statuses only: never prompt text,
// model output or response bodies, so they are safe to log (CLAUDE.md section 9).

export type ProviderErrorCode =
  'unavailable' | 'timeout' | 'http-error' | 'bad-response' | 'refused';

/** One provider call failed. The router catches it and moves to the next provider. */
export class LlmProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly provider: ProviderId;
  readonly status: number | undefined;

  constructor(
    provider: ProviderId,
    code: ProviderErrorCode,
    options: { status?: number; cause?: unknown } = {},
  ) {
    const status = options.status === undefined ? '' : ` (HTTP ${options.status})`;
    super(`LLM provider ${provider} failed: ${code}${status}`, { cause: options.cause });
    this.name = 'LlmProviderError';
    this.provider = provider;
    this.code = code;
    this.status = options.status;
  }
}

/** The providers configuration is invalid. Thrown at startup, never per request. */
export class LlmConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Invalid LLM providers config: ${problems.join('; ')}`);
    this.name = 'LlmConfigError';
    this.problems = problems;
  }
}

export type LlmRouterErrorCode =
  | 'LLM_QUOTA_EXCEEDED'
  | 'LLM_NO_ELIGIBLE_PROVIDER'
  | 'LLM_UNAVAILABLE'
  | 'LLM_OUTPUT_INVALID'
  | 'LLM_INPUT_INVALID'
  | 'LLM_ABORTED';

/** Typed errors the router and harness return to callers; the UI maps `code` to a message. */
export class LlmRouterError extends Error {
  readonly code: LlmRouterErrorCode;

  constructor(code: LlmRouterErrorCode, message: string) {
    super(message);
    this.name = 'LlmRouterError';
    this.code = code;
  }
}

/** The user's LLM quota is used up (MON-03). No provider was called for this attempt. */
export class LlmQuotaExceededError extends LlmRouterError {
  readonly resetsAt: Date;
  /** An earlier attempt of the same call reached a non-EU provider (PRV-04 record keeping). */
  readonly leftEu: boolean;

  constructor(resetsAt: Date, leftEu = false) {
    super('LLM_QUOTA_EXCEEDED', 'LLM quota exceeded for this user');
    this.name = 'LlmQuotaExceededError';
    this.resetsAt = resetsAt;
    this.leftEu = leftEu;
  }
}

/** No provider may serve this request (disabled, locale off, or non-EU without opt-in). */
export class LlmNoEligibleProviderError extends LlmRouterError {
  /** An earlier stage of the same parse was handled outside the EU (S-12, S11-12). */
  readonly leftEu: boolean;

  constructor(leftEu = false) {
    super('LLM_NO_ELIGIBLE_PROVIDER', 'No eligible LLM provider for this request');
    this.name = 'LlmNoEligibleProviderError';
    this.leftEu = leftEu;
  }
}

/** Every eligible provider was tried and failed. */
export class LlmUnavailableError extends LlmRouterError {
  readonly attempts: { provider: ProviderId; code: ProviderErrorCode }[];
  /** A non-EU provider received the request before failing (PRV-04 record keeping). */
  readonly leftEu: boolean;

  constructor(attempts: { provider: ProviderId; code: ProviderErrorCode }[], leftEu: boolean) {
    super(
      'LLM_UNAVAILABLE',
      `All LLM providers failed: ${attempts.map((a) => `${a.provider}=${a.code}`).join(', ')}`,
    );
    this.name = 'LlmUnavailableError';
    this.attempts = attempts;
    this.leftEu = leftEu;
  }
}

/**
 * The caller cancelled (S11-10), for example because the parent closed the page. No further
 * provider is tried after the abort.
 */
export class LlmAbortedError extends LlmRouterError {
  /** An attempt before the abort reached a non-EU provider (PRV-04 record keeping). */
  readonly leftEu: boolean;

  constructor(leftEu: boolean) {
    super('LLM_ABORTED', 'LLM request cancelled by the caller');
    this.name = 'LlmAbortedError';
    this.leftEu = leftEu;
  }
}

/** The parent's text cannot be parsed: blank, or longer than the harness accepts (S-12). */
export class LlmInputError extends LlmRouterError {
  readonly reason: 'empty' | 'too-long';

  constructor(reason: 'empty' | 'too-long') {
    super('LLM_INPUT_INVALID', `Routine text is ${reason === 'empty' ? 'empty' : 'too long'}`);
    this.name = 'LlmInputError';
    this.reason = reason;
  }
}

/** Model output failed schema validation twice (LLM-04). Issues carry paths, never values. */
export class LlmOutputInvalidError extends LlmRouterError {
  readonly issues: SchemaIssue[];
  /** One of the two attempts was handled outside the EU. */
  readonly leftEu: boolean;

  constructor(issues: SchemaIssue[], leftEu: boolean) {
    super('LLM_OUTPUT_INVALID', 'LLM output failed schema validation after one retry');
    this.name = 'LlmOutputInvalidError';
    this.issues = issues;
    this.leftEu = leftEu;
  }
}

/**
 * Marks a failure of a later call with `leftEu` when an earlier call of the same parse left
 * the EU (S11-12, PRV-04). The four typed errors are copied with `leftEu: true`; any other
 * error becomes `LlmUnavailableError` with `leftEu: true`, because a foreign error has no
 * field for it and its message may hold content (fail closed).
 */
export function withEarlierLeftEu(error: unknown, earlier: boolean): unknown {
  if (!earlier) return error;
  if (error instanceof LlmOutputInvalidError) return new LlmOutputInvalidError(error.issues, true);
  if (error instanceof LlmUnavailableError) return new LlmUnavailableError(error.attempts, true);
  if (error instanceof LlmQuotaExceededError)
    return new LlmQuotaExceededError(error.resetsAt, true);
  if (error instanceof LlmNoEligibleProviderError) return new LlmNoEligibleProviderError(true);
  if (error instanceof LlmAbortedError) return new LlmAbortedError(true);
  return new LlmUnavailableError([], true);
}
