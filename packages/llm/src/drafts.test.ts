import { validateRoutine } from '@picto/schema';
import { describe, expect, it } from 'vitest';
import { createRoutineDrafts } from './drafts.js';
import type { ParsedRoutine, StepParser } from './harness.js';
import { createFakeStepMatcher } from './testing/fake-step-matcher.js';

// S-22: a typed routine becomes a draft routine document: parse (harness) then assemble with
// retrieval. The account is the session's user; nothing else names it (S21-10, S10-8 c).

const CHILD = '0b5c8d1e-6f7a-4b8c-9d0e-1f2a3b4c5d6e';
const USER = '1c6d9e2f-7a8b-4c9d-8e1f-2a3b4c5d6e7f';

const parsed: ParsedRoutine = {
  locale: 'nl-BE',
  title: 'Ochtend',
  partOfDay: 'morning',
  layoutSuggestion: null,
  steps: [
    {
      intent: 'get up',
      conceptHint: 'daily.get-up',
      hintSource: 'model',
      time: '07:00',
      label: 'Opstaan',
    },
    {
      intent: 'practise piano',
      conceptHint: null,
      hintSource: 'model',
      time: null,
      label: 'Piano oefenen',
    },
  ],
  provenance: {
    promptId: 'parse-steps@1.0.0',
    modelProvider: 'self-hosted',
    modelId: 'dev-model:7b',
    leftEu: false,
  },
  stages: {
    parseSteps: {
      promptId: 'parse-steps@1.0.0',
      modelProvider: 'self-hosted',
      modelId: 'dev-model:7b',
      leftEu: false,
      attempts: 1,
    },
    localiseLabels: {
      promptId: 'localise-labels@1.0.0',
      modelProvider: 'self-hosted',
      modelId: 'dev-model:7b',
      leftEu: false,
      attempts: 1,
    },
  },
};

function recordingParser() {
  const calls: Parameters<StepParser['parse']>[] = [];
  const parser: StepParser = {
    parse: async (...args) => {
      calls.push(args);
      return parsed;
    },
  };
  return { parser, calls };
}

describe('createRoutineDrafts (S-22)', () => {
  it('parses with the session user and locale, then assembles a valid text routine', async () => {
    const { parser, calls } = recordingParser();
    const matcher = createFakeStepMatcher();
    const drafts = createRoutineDrafts({
      parser,
      matcher,
      setId: 'test-set',
      paper: () => ({ size: 'A4', orientation: 'portrait' }),
    });
    const controller = new AbortController();
    const { routine, labelFlags } = await drafts.create({
      userId: USER,
      childId: CHILD,
      locale: 'nl-BE',
      text: 'opstaan om 7 uur, piano oefenen',
      signal: controller.signal,
    });

    expect(calls).toEqual([
      [
        { userId: USER, locale: 'nl-BE' },
        { text: 'opstaan om 7 uur, piano oefenen', signal: controller.signal },
      ],
    ]);
    expect(validateRoutine(routine).ok).toBe(true);
    expect(routine.childId).toBe(CHILD);
    expect(routine.provenance?.inputMode).toBe('text');
    expect(routine.steps).toHaveLength(2);
    expect(routine.steps[1]?.match?.candidates).toHaveLength(3);
    expect(matcher.calls.map(([, ctx]) => ctx)).toEqual([
      { childId: CHILD, accountId: USER, setId: 'test-set' },
      { childId: CHILD, accountId: USER, setId: 'test-set' },
    ]);
    expect(Array.isArray(labelFlags)).toBe(true);
  });

  it('takes the paper for the routine locale', async () => {
    const { parser } = recordingParser();
    const seen: string[] = [];
    const drafts = createRoutineDrafts({
      parser,
      matcher: createFakeStepMatcher(),
      setId: 'test-set',
      paper: (locale) => {
        seen.push(locale);
        return { size: 'Letter', orientation: 'portrait' };
      },
    });
    const { routine } = await drafts.create({
      userId: USER,
      childId: CHILD,
      locale: 'nl-BE',
      text: 'opstaan',
    });
    expect(seen).toEqual(['nl-BE']);
    expect(routine.layout.paper).toEqual({ size: 'Letter', orientation: 'portrait' });
  });
});
