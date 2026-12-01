import type { Match, SymbolRef } from '@picto/schema';
import type { StepMatcher } from '../assemble.js';

// In-memory StepMatcher for assembly tests. With a concept hint it resolves to a fixture
// symbol for that concept; without one it leaves the step unresolved with 3 candidates,
// as retrieval does under the threshold (PIC-04). Never touches a database or network.

const fixtureSymbol = (conceptId: string): SymbolRef => ({
  kind: 'set',
  setId: 'test-set',
  setVersion: '1.0.0',
  symbolId: `fx-${conceptId}`,
});

export function createFakeStepMatcher(): StepMatcher & {
  calls: Parameters<StepMatcher['match']>[];
} {
  const calls: Parameters<StepMatcher['match']>[] = [];
  return {
    calls,
    async match(step, ctx) {
      calls.push([step, ctx]);
      if (step.conceptHint) {
        return {
          conceptId: step.conceptHint,
          symbol: fixtureSymbol(step.conceptHint),
          match: { method: 'hybrid-retrieval', confidence: 0.9 },
        };
      }
      const candidate = (conceptId: string, score: number) => ({
        conceptId,
        symbol: fixtureSymbol(conceptId),
        score,
      });
      const candidates: NonNullable<Match['candidates']> = [
        candidate('daily.wait', 0.5),
        candidate('daily.rest', 0.4),
        candidate('play.free-play', 0.3),
      ];
      return {
        conceptId: 'daily.wait',
        symbol: { kind: 'unresolved' },
        match: { method: 'hybrid-retrieval', confidence: 0.5, candidates },
      };
    },
  };
}
