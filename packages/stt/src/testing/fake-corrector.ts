import type { CorrectionInput, TranscriptCorrector } from '../correction.js';

export interface FakeCorrector extends TranscriptCorrector {
  /** Every input the corrector received, in order. */
  calls: CorrectionInput[];
}

/** A corrector that answers with `reply` (sync or async) and records its inputs. */
export function createFakeCorrector(
  reply: (input: CorrectionInput) => string | Promise<string>,
): FakeCorrector {
  const calls: CorrectionInput[] = [];
  return {
    calls,
    async correct(input) {
      calls.push(input);
      return reply(input);
    },
  };
}
