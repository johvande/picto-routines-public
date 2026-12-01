// Per-user quotas for LLM and STT calls (MON-03). The router consumes one unit before
// every provider call, fallbacks included, and gives it back when the adapter stopped
// before sending anything (S-13 review). Limits and persistence are open (S11-1 in
// docs/open-questions.md); the in-memory store serves dev and tests until then.

export type QuotaKind = 'llm' | 'stt';

export interface QuotaDecision {
  allowed: boolean;
  remaining: number;
  /** When the current window ends and the count starts again. */
  resetsAt: Date;
}

export interface QuotaLimit {
  max: number;
  windowMs: number;
}

export interface QuotaStore {
  /** Checks and, when allowed, counts one call in a single step, so parallel calls cannot overshoot. */
  consume(userId: string, kind: QuotaKind): Promise<QuotaDecision>;
  /**
   * Gives back the unit an allowed `consume` counted, when nothing was sent. Ignored once that
   * decision's window has ended, and never takes the count below zero.
   */
  refund(userId: string, kind: QuotaKind, decision: QuotaDecision): Promise<void>;
}

/** Fixed windows aligned to the epoch (a 1-day window resets at 00:00 UTC). */
export function createInMemoryQuotaStore(options: {
  limits: Partial<Record<QuotaKind, QuotaLimit>>;
  now?: () => number;
}): QuotaStore {
  const now = options.now ?? Date.now;
  const counts = new Map<string, { windowStart: number; used: number }>();

  return {
    async consume(userId, kind) {
      const limit = options.limits[kind];
      if (!limit) throw new Error(`No quota limit configured for ${kind}`);
      const t = now();
      const windowStart = Math.floor(t / limit.windowMs) * limit.windowMs;
      const resetsAt = new Date(windowStart + limit.windowMs);
      const key = `${kind}\u0000${userId}`;
      const entry = counts.get(key);
      const used = entry && entry.windowStart === windowStart ? entry.used : 0;
      if (used >= limit.max) return { allowed: false, remaining: 0, resetsAt };
      counts.set(key, { windowStart, used: used + 1 });
      return { allowed: true, remaining: limit.max - used - 1, resetsAt };
    },
    async refund(userId, kind, decision) {
      const limit = options.limits[kind];
      if (!limit || !decision.allowed) return;
      const entry = counts.get(`${kind}\u0000${userId}`);
      const windowStart = decision.resetsAt.getTime() - limit.windowMs;
      if (entry && entry.windowStart === windowStart && entry.used > 0) entry.used -= 1;
    },
  };
}
