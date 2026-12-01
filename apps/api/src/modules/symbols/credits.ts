import type { FastifyInstance } from 'fastify';

// Credits page data (PIC-07): every enabled symbol set with its licence and attribution.
// Public information only: no commercial flags, no counts, no user data.

export interface CreditEntry {
  setId: string;
  setVersion: string;
  name: string;
  /** SPDX ID or licence name. */
  licence: string;
  /** Exact credit line, as printed in the PDF footer. */
  attribution: string;
  sourceUrl?: string;
}

export interface CreditsSource {
  /** Enabled sets that are imported, in the configured order. */
  listCredits(): Promise<CreditEntry[]>;
}

export function registerCreditsRoutes(app: FastifyInstance, source: CreditsSource | undefined) {
  // 503 with a fixed code when the symbol database is missing or fails; no error detail.
  app.get('/v1/credits', async (_req, reply) => {
    if (!source) return reply.code(503).send({ error: 'credits-unavailable' });
    try {
      return { sets: await source.listCredits() };
    } catch {
      return reply.code(503).send({ error: 'credits-unavailable' });
    }
  });
}
