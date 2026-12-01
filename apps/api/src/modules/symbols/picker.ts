import type { FastifyInstance } from 'fastify';

// Visual symbol picker data (S-23, A11Y-02, PIC-04): the symbols of the enabled sets with
// their concept, category and name in the routine's language, so a parent can browse by
// category without typing or search by word. Public licensed data only (the same symbols the
// public bucket serves, BE-05): no user data, no login, like the credits route. The search
// text stays in this request; nothing here logs.

export interface PickerSymbolRef {
  setId: string;
  setVersion: string;
  symbolId: string;
}

/** One symbol for one concept, in one locale. */
export interface PickerEntry {
  conceptId: string;
  /** The concept's category (the part of the concept ID before the first dot). */
  category: string;
  ref: PickerSymbolRef;
  /** Name in the locale, shown on the button and used as the default step label. */
  name: string;
  /** Words a search matches: the name, the concept's synonyms and the symbol's keywords. */
  terms: string[];
  /** Public image URL, or null while there is none (open question S22-4). */
  imageUrl: string | null;
}

export interface SymbolPickerSource {
  /** Every symbol of the enabled sets, named in the locale. */
  list(locale: string): Promise<PickerEntry[]>;
}

/** At most this many results per answer. */
export const PICKER_LIMIT = 60;
const MAX_QUERY_LENGTH = 80;
// A category is the first segment of a concept ID (routine.schema.json `conceptId`).
const CATEGORY = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Text as the search compares it (I18N-06): NFD without combining marks, lower case in the
 * locale, NFC. Script-agnostic, so Greek and Cyrillic fold the same way as Latin.
 */
export function searchKey(text: string, locale: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase(locale)
    .normalize('NFC')
    .trim();
}

/** One query parameter, or undefined when it is missing; null when it is repeated. */
function single(value: unknown): string | undefined | null {
  if (value === undefined) return undefined;
  return typeof value === 'string' ? value : null;
}

function pickerQuery(raw: unknown) {
  const query = (raw ?? {}) as Record<string, unknown>;
  const localeRaw = single(query['locale']);
  const q = single(query['q']);
  const category = single(query['category']);
  if (!localeRaw || q === null || category === null) return undefined;
  let locale: string | undefined;
  try {
    locale = Intl.getCanonicalLocales(localeRaw)[0];
  } catch {
    return undefined;
  }
  if (!locale) return undefined;
  if (q !== undefined && [...q].length > MAX_QUERY_LENGTH) return undefined;
  if (category !== undefined && category !== '' && !CATEGORY.test(category)) return undefined;
  return { locale, q: q ?? '', category: category ?? '' };
}

export function registerSymbolPickerRoutes(
  app: FastifyInstance,
  source: SymbolPickerSource | undefined,
): void {
  app.get('/v1/symbols/picker', async (request, reply) => {
    const query = pickerQuery(request.query);
    if (!query) return reply.code(400).send({ error: 'invalid-picker-query' });
    if (!source) return reply.code(503).send({ error: 'symbols-unavailable' });
    let entries: PickerEntry[];
    try {
      entries = await source.list(query.locale);
    } catch {
      return reply.code(503).send({ error: 'symbols-unavailable' });
    }

    const counts = new Map<string, number>();
    for (const e of entries) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
    const categories = [...counts.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([id, count]) => ({ id, count }));

    const needle = searchKey(query.q.normalize('NFC'), query.locale);
    // Neither a category nor a search: the parent picks a category first.
    if (needle === '' && query.category === '') return { categories, results: [] };
    const collator = new Intl.Collator(query.locale);
    const results = entries
      .filter((e) => query.category === '' || e.category === query.category)
      .filter(
        (e) => needle === '' || e.terms.some((t) => searchKey(t, query.locale).includes(needle)),
      )
      .sort(
        (a, b) => collator.compare(a.name, b.name) || collator.compare(a.conceptId, b.conceptId),
      )
      .slice(0, PICKER_LIMIT)
      .map(({ conceptId, category, ref, name, imageUrl }) => ({
        conceptId,
        category,
        ref,
        name,
        imageUrl,
      }));
    return { categories, results };
  });
}
