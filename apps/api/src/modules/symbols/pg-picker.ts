import type { EnabledSet } from './enabled-sets.js';
import type { CreditsQuery } from './pg-credits.js';
import type { PickerEntry, SymbolPickerSource } from './picker.js';

// Reads the symbols module's own tables (packages/symbols/migrations) for the picker (S-23).
// Kept here instead of in @picto/symbols only because the compiled API cannot import that
// package yet (open questions S05-11 and S07-6), like the credits query.
// One row per symbol, concept and matching label locale (exact locale and its language).
// Deprecated concepts are left out: the picker offers only concepts in use (PIC-03).

const SELECT_ENTRIES = `
  SELECT s.set_id, s.set_version, s.symbol_id, s.record -> 'keywords' AS keywords,
         c.concept_id, c.category, cl.locale AS label_locale, cl.label, cl.synonyms
    FROM symbols s
    JOIN unnest($1::text[], $2::text[]) AS e(set_id, set_version)
      ON s.set_id = e.set_id AND s.set_version = e.set_version
    JOIN symbol_concepts sc
      ON sc.set_id = s.set_id AND sc.set_version = s.set_version AND sc.symbol_id = s.symbol_id
    JOIN concepts c ON c.concept_id = sc.concept_id AND NOT c.deprecated
    LEFT JOIN concept_labels cl ON cl.concept_id = c.concept_id AND cl.locale = ANY ($3::text[])`;

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? (v as unknown[]).filter((x): x is string => typeof x === 'string') : [];

const languageOf = (tag: string) => tag.split('-')[0] ?? tag;

/**
 * Keywords of the record in the locale: the exact tag first, then tags of the language.
 * Also names symbols in the routines pipeline's symbol views (W-11).
 */
export function keywordsFor(raw: unknown, locale: string): string[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
  const byTag = raw as Record<string, unknown>;
  const language = languageOf(locale);
  const tags = Object.keys(byTag)
    .filter((tag) => tag === locale || languageOf(tag) === language)
    .sort((a, b) => Number(b === locale) - Number(a === locale));
  return tags.flatMap((tag) => strings(byTag[tag]));
}

export function createPgSymbolPickerSource(
  query: CreditsQuery,
  enabled: EnabledSet[],
): SymbolPickerSource {
  return {
    async list(locale) {
      if (enabled.length === 0) return [];
      const language = languageOf(locale);
      const rows = await query(SELECT_ENTRIES, [
        enabled.map((s) => s.setId),
        enabled.map((s) => s.setVersion),
        [...new Set([locale, language])],
      ]);

      // One entry per symbol and concept; the exact-locale label wins over the language's.
      const entries = new Map<string, { row: Record<string, unknown>; exact: boolean }>();
      for (const row of rows) {
        const key = JSON.stringify([
          row['set_id'],
          row['set_version'],
          row['symbol_id'],
          row['concept_id'],
        ]);
        const exact = row['label_locale'] === locale;
        const seen = entries.get(key);
        if (
          !seen ||
          (exact && !seen.exact) ||
          (seen.row['label'] == null && row['label'] != null)
        ) {
          entries.set(key, { row, exact });
        }
      }

      return [...entries.values()].map(({ row }): PickerEntry => {
        const conceptId = String(row['concept_id']);
        const label = typeof row['label'] === 'string' ? row['label'] : undefined;
        const keywords = keywordsFor(row['keywords'], locale);
        const name = label ?? keywords[0] ?? conceptId;
        return {
          conceptId,
          category: String(row['category']),
          ref: {
            setId: String(row['set_id']),
            setVersion: String(row['set_version']),
            symbolId: String(row['symbol_id']),
          },
          name,
          terms: [...new Set([name, ...strings(row['synonyms']), ...keywords])],
          // No public symbol URL is configured yet (open question S22-4).
          imageUrl: null,
        };
      });
    },
  };
}
