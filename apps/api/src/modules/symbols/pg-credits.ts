import type { CreditEntry, CreditsSource } from './credits.js';
import type { EnabledSet } from './enabled-sets.js';

// Reads the symbols module's own `symbol_sets` table (packages/symbols/migrations). Kept
// here instead of in PgSymbolRepository only because the compiled API cannot import that
// package yet (open questions S05-11 and S07-6).

export type CreditsQuery = (sql: string, values: unknown[]) => Promise<Record<string, unknown>[]>;

interface SetRow {
  set_id: string;
  set_version: string;
  name: string;
  licence: string;
  attribution: string;
  source_url: string | null;
}

const SELECT_SETS = `
  SELECT s.set_id, s.set_version, s.name, s.licence, s.attribution, s.source_url
    FROM symbol_sets s
    JOIN unnest($1::text[], $2::text[]) AS e(set_id, set_version)
      ON s.set_id = e.set_id AND s.set_version = e.set_version`;

const key = (setId: string, setVersion: string) => JSON.stringify([setId, setVersion]);

export function createPgCreditsSource(query: CreditsQuery, enabled: EnabledSet[]): CreditsSource {
  return {
    async listCredits() {
      if (enabled.length === 0) return [];
      const rows = (await query(SELECT_SETS, [
        enabled.map((s) => s.setId),
        enabled.map((s) => s.setVersion),
      ])) as unknown as SetRow[];
      const byKey = new Map(rows.map((r) => [key(r.set_id, r.set_version), r]));
      return enabled.flatMap(({ setId, setVersion }): CreditEntry[] => {
        const r = byKey.get(key(setId, setVersion));
        if (!r) return [];
        return [
          {
            setId,
            setVersion,
            name: r.name,
            licence: r.licence,
            attribution: r.attribution,
            ...(r.source_url === null ? {} : { sourceUrl: r.source_url }),
          },
        ];
      });
    },
  };
}
