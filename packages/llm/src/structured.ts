import type { SchemaIssue, ValidationResult } from '@picto/schema';
import { LlmOutputInvalidError, withEarlierLeftEu } from './errors.js';
import type { LlmRouter, RouteContext, RoutedResponse, RouterRequest } from './router.js';

// Structured output with one retry (LLM-01, LLM-04, llm-harness-spec section 5). The
// prompts, two-stage flow and cache that use this arrive in S-12. Both attempts go through
// the router, so each one is quota-checked and EU-routed.

export interface StructuredResult<T> {
  value: T;
  /** The response whose output was accepted. */
  response: RoutedResponse;
  attempts: 1 | 2;
  /** True when any attempt left the EU; use this, not `response.leftEu`, for provenance. */
  leftEu: boolean;
}

const NOT_JSON: SchemaIssue = { path: '/', keyword: 'json', message: 'not valid JSON' };

function check<T>(
  content: string,
  validate: (data: unknown) => ValidationResult<T>,
): ValidationResult<T> {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    return { ok: false, issues: [NOT_JSON] };
  }
  return validate(data);
}

/** Issues carry JSON pointers and rule names only, never the rejected values. */
function feedback(issues: SchemaIssue[]): string {
  const lines = issues.map((i) => `- ${i.path}: ${i.message} (${i.keyword})`);
  return [
    'Your previous answer did not match the required JSON Schema.',
    'Problems:',
    ...lines,
    'Answer again with only JSON that matches the schema.',
  ].join('\n');
}

export async function completeStructured<T>(
  router: LlmRouter,
  ctx: RouteContext,
  request: RouterRequest,
  validate: (data: unknown) => ValidationResult<T>,
): Promise<StructuredResult<T>> {
  const first = await router.complete(ctx, request);
  const firstCheck = check(first.content, validate);
  if (firstCheck.ok) {
    return { value: firstCheck.value, response: first, attempts: 1, leftEu: first.leftEu };
  }

  const retry: RouterRequest = {
    ...request,
    messages: [...request.messages, { role: 'user', content: feedback(firstCheck.issues) }],
  };
  let second: RoutedResponse;
  try {
    second = await router.complete(ctx, retry);
  } catch (error) {
    // The first attempt was sent; a failed retry must still report where it went (PRV-04).
    throw withEarlierLeftEu(error, first.leftEu);
  }
  const leftEu = first.leftEu || second.leftEu;
  const secondCheck = check(second.content, validate);
  if (secondCheck.ok) return { value: secondCheck.value, response: second, attempts: 2, leftEu };
  throw new LlmOutputInvalidError(secondCheck.issues, leftEu);
}
