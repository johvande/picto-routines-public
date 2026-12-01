// Symbol matching for one step (PIC-04, ADR-0027): symbol memory first (child, then
// account default), then hybrid keyword plus embedding search with re-rank. Under the
// confidence threshold the step stays unresolved and the parent picks 1 of exactly 3
// candidates. Weights and threshold come from config/retrieval.json.
import type { ConceptId, Match, SymbolRef, Uuid } from '@picto/schema';
import type { RetrievalConfig } from './config.js';
import type { KeywordIndex, KeywordQuery, SetSymbol } from './keyword.js';
import type { VectorIndex } from './vector.js';

export interface RankedCandidate {
  conceptId: ConceptId;
  symbol: SetSymbol;
  /** Hybrid score, 0 to 1. */
  score: number;
  /** Keyword score, 0 when keyword search did not return this candidate. */
  keywordScore: number;
  /** Cosine similarity, 0 when vector search did not return this candidate. */
  vectorScore: number;
}

/** A symbol remembered for a concept (S-10 stores these; PIC-06). */
export interface RememberedSymbol {
  symbol: Exclude<SymbolRef, { kind: 'unresolved' }>;
  /** `child`: picked for this child. `account`: the parent's default for every child. */
  source: 'child' | 'account';
}

/**
 * Hook for per-child memory and the account default (PIC-06), implemented by
 * createSymbolMemory (memory.ts, S-10). Keyed on concept ID, so it needs a concept hint.
 */
export interface SymbolMemory {
  lookup(query: {
    childId: Uuid;
    accountId: Uuid;
    conceptId: ConceptId;
    set: { setId: string; setVersion: string };
  }): Promise<RememberedSymbol | undefined>;
}

export interface MatchStep extends KeywordQuery {
  /** Concept from LLM stage 1. Used for the memory lookup; not used in scoring (S09-8). */
  conceptHint?: ConceptId;
}

export interface MatchContext {
  childId: Uuid;
  accountId: Uuid;
  setId: string;
}

/** Which signals found the best candidate. Not part of the routine schema (S09-7). */
export type MatchSignal = 'memory' | 'keyword' | 'vector' | 'hybrid';

export interface MatchResult {
  /** Concept of the chosen (or, when unresolved, best) candidate. */
  conceptId: ConceptId;
  /** `{ kind: 'unresolved' }` under the threshold. */
  symbol: SymbolRef;
  /** Valid as `step.match` in routine.schema.json. */
  match: Match;
  signal: MatchSignal;
}

export interface Retriever {
  /** All hybrid candidates, best first. Throws EmptyLabelError for a blank label. */
  rank(query: KeywordQuery): Promise<RankedCandidate[]>;
  match(step: MatchStep, ctx: MatchContext): Promise<MatchResult>;
}

export class EmptyLabelError extends Error {
  override name = 'EmptyLabelError';
  constructor() {
    super('Label is empty');
  }
}

/** Under the threshold there must be 3 different symbols to choose from. */
export class NotEnoughCandidatesError extends Error {
  override name = 'NotEnoughCandidatesError';
  constructor(found: number) {
    super(`Need 3 different candidate symbols, found ${found}`);
  }
}

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const round = (x: number) => Math.round(x * 1e6) / 1e6;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function signalOf(c: RankedCandidate): MatchSignal {
  if (c.keywordScore > 0 && c.vectorScore > 0) return 'hybrid';
  return c.keywordScore > 0 ? 'keyword' : 'vector';
}

export function createRetriever(args: {
  set: { setId: string; setVersion: string };
  keyword: KeywordIndex;
  vectors: VectorIndex;
  config: RetrievalConfig;
  memory?: SymbolMemory;
}): Retriever {
  const { set, keyword, vectors, config, memory } = args;
  const { keywordWeight, vectorWeight } = config.hybrid;

  async function rank(query: KeywordQuery): Promise<RankedCandidate[]> {
    const label = query.label.normalize('NFC').trim();
    if (label === '') throw new EmptyLabelError();
    const q = { label, locale: query.locale };
    const limit = config.candidatePool;
    const kw = keyword.search(q, { limit });
    // Keyword hits outside the vector pool still get their real similarity, so an exact
    // label is never capped at keywordWeight by a missing measurement.
    const vec = await vectors.search(q, {
      limit,
      alsoSymbolIds: [...new Set(kw.map((k) => k.symbol.symbolId))],
    });

    const merged = new Map<string, RankedCandidate>();
    const entry = (conceptId: ConceptId, symbol: SetSymbol) => {
      const key = JSON.stringify([conceptId, symbol.symbolId]);
      let c = merged.get(key);
      if (!c) {
        c = { conceptId, symbol: { ...symbol }, score: 0, keywordScore: 0, vectorScore: 0 };
        merged.set(key, c);
      }
      return c;
    };
    for (const k of kw) entry(k.conceptId, k.symbol).keywordScore = k.score;
    for (const v of vec) entry(v.conceptId, v.symbol).vectorScore = v.similarity;

    const ranked = [...merged.values()];
    for (const c of ranked) {
      // Clamped: a similarity a hair over 1 (float error) must not give a score over 1.
      c.score = clamp01(
        round(keywordWeight * c.keywordScore + vectorWeight * Math.max(0, c.vectorScore)),
      );
    }
    return ranked.sort(
      (a, b) =>
        b.score - a.score ||
        byCodeUnit(a.conceptId, b.conceptId) ||
        byCodeUnit(a.symbol.symbolId, b.symbol.symbolId),
    );
  }

  return {
    rank,
    async match(step, ctx) {
      if (ctx.setId !== set.setId) throw new Error('match() was called for another symbol set');

      if (memory && step.conceptHint) {
        const hit = await memory.lookup({
          childId: ctx.childId,
          accountId: ctx.accountId,
          conceptId: step.conceptHint,
          set: { ...set },
        });
        if (hit) {
          return {
            conceptId: step.conceptHint,
            symbol: hit.symbol,
            match: {
              method: hit.source === 'child' ? 'child-memory' : 'account-default',
              confidence: 1,
            },
            signal: 'memory',
          };
        }
      }

      const ranked = await rank(step);
      const top = ranked[0];
      const confidence = top?.score ?? 0;
      if (top && confidence >= config.confidenceThreshold) {
        return {
          conceptId: top.conceptId,
          symbol: top.symbol,
          match: { method: 'hybrid-retrieval', confidence },
          signal: signalOf(top),
        };
      }

      // One candidate per symbol, so the parent sees 3 different pictures.
      const seen = new Set<string>();
      const shortlist = ranked.filter((c) => {
        if (seen.has(c.symbol.symbolId)) return false;
        seen.add(c.symbol.symbolId);
        return true;
      });
      const [a, b, c] = shortlist;
      if (!top || !a || !b || !c) throw new NotEnoughCandidatesError(shortlist.length);
      const candidate = (x: RankedCandidate) => ({
        conceptId: x.conceptId,
        symbol: x.symbol,
        score: x.score,
      });
      return {
        conceptId: top.conceptId,
        symbol: { kind: 'unresolved' },
        match: {
          method: 'hybrid-retrieval',
          confidence,
          candidates: [candidate(a), candidate(b), candidate(c)],
        },
        signal: signalOf(top),
      };
    },
  };
}
