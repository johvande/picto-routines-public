import type { Paper, Routine } from '@picto/schema';
import { assembleRoutine, type StepMatcher } from './assemble.js';
import type { StepParser } from './harness.js';
import type { LabelFlag } from './label-check.js';

// S-22: a typed routine becomes a draft routine document. The harness parses the text
// (LLM-06), retrieval picks the symbols (PIC-04, never the model, LLM-01). The account is
// always the session user: the API passes `userId` from the session only (S21-10, S10-8 c).

export interface RoutineDraftInput {
  /** The logged-in parent; also the account for symbol memory. */
  userId: string;
  childId: string;
  /** The account locale, canonical BCP 47 case (S11-11). */
  locale: string;
  text: string;
  signal?: AbortSignal;
}

export interface RoutineDrafts {
  create(input: RoutineDraftInput): Promise<{ routine: Routine; labelFlags: LabelFlag[] }>;
}

export function createRoutineDrafts(options: {
  parser: StepParser;
  matcher: StepMatcher;
  /** The active symbol set. */
  setId: string;
  /** Default paper for a locale (packages/i18n locale formats, I18N-05). */
  paper: (locale: string) => Paper;
}): RoutineDrafts {
  return {
    async create(input) {
      const parsed = await options.parser.parse(
        { userId: input.userId, locale: input.locale },
        { text: input.text, ...(input.signal && { signal: input.signal }) },
      );
      return assembleRoutine(parsed, {
        matcher: options.matcher,
        childId: input.childId,
        accountId: input.userId,
        setId: options.setId,
        inputMode: 'text',
        paper: options.paper(parsed.locale),
      });
    },
  };
}
