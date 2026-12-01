// Vector retrieval (PIC-04, PIC-05): one embedded document per symbol and language, stored
// with the embedding model ID and an index version (SymbolEmbeddingStore, pgvector). The
// index version changes whenever the stored vectors would change: another recipe, model,
// document prefix or document text. Searching checks the stored build against the
// configured model and the expected index version and refuses a stale one, so a model
// change forces a rebuild instead of mixing vectors.
import { createHash } from 'node:crypto';
import type { ConceptId } from '@picto/schema';
import type { SymbolEmbeddingStore, SymbolRepository } from '@picto/symbols';
import type { RetrievalConfig } from './config.js';
import type { EmbeddingProvider } from './embeddings/types.js';
import { DEFAULT_LIMIT, registryLocale, type KeywordQuery, type SetSymbol } from './keyword.js';

/** Bump when the way documents are built changes; part of every index version. */
export const INDEX_RECIPE = 'r2';
const DOCUMENT_SEPARATOR = '; ';

export type VectorCorpusSource = Pick<SymbolRepository, 'listConcepts' | 'listSymbols'>;

export interface VectorBuildReport {
  /** Registry default locale of the language, the key of the stored build. */
  locale: string;
  modelId: string;
  indexVersion: string;
  /** null when the language has no documents and nothing was built. */
  dimensions: number | null;
  symbols: number;
  outcome: 'built' | 'unchanged' | 'empty';
}

export interface VectorCandidate {
  conceptId: ConceptId;
  symbol: SetSymbol;
  /** Cosine similarity of query and symbol document, -1 to 1. */
  similarity: number;
}

export interface VectorIndex {
  /** Throws UnknownLocaleError, VectorIndexStaleError, or the embedder's errors. */
  search(
    query: KeywordQuery,
    opts?: {
      /** Most symbols to return; each symbol gives one candidate per concept. */
      limit?: number;
      /** Symbols to score as well, beyond the limit (keyword hits outside the vector pool). */
      alsoSymbolIds?: string[];
    },
  ): Promise<VectorCandidate[]>;
}

export type StaleReason = 'missing' | 'model-changed' | 'index-changed' | 'dimensions-changed';

/** The stored vectors do not fit the configured model or the current documents. Rebuild. */
export class VectorIndexStaleError extends Error {
  override name = 'VectorIndexStaleError';
  constructor(readonly reason: StaleReason) {
    super(`Vector index needs a rebuild: ${reason}`);
  }
}

interface SetRef {
  setId: string;
  setVersion: string;
}

interface Document {
  symbolId: string;
  conceptIds: ConceptId[];
  text: string;
}

const languageOf = (tag: string) => new Intl.Locale(tag).language;
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Documents of one set version per language, in symbol ID order. Reads the source once. */
async function readDocuments(source: VectorCorpusSource, set: SetRef) {
  const [concepts, records] = await Promise.all([
    source.listConcepts(),
    source.listSymbols(set.setId, set.setVersion),
  ]);
  const conceptById = new Map(concepts.filter((c) => !c.deprecated).map((c) => [c.id, c]));
  return (language: string, prefix: string): Document[] => {
    const docs: Document[] = [];
    for (const record of records) {
      const terms = new Set<string>();
      const add = (tag: string, term: string) => {
        if (languageOf(tag) === language) terms.add(term.normalize('NFC'));
      };
      for (const id of record.conceptIds) {
        for (const [tag, l] of Object.entries(conceptById.get(id)?.labels ?? {})) {
          for (const term of [l.label, ...l.synonyms]) add(tag, term);
        }
      }
      for (const [tag, list] of Object.entries(record.keywords)) {
        for (const term of list ?? []) add(tag, term);
      }
      if (terms.size === 0) continue;
      docs.push({
        symbolId: record.symbolId,
        conceptIds: [...record.conceptIds],
        // Code-unit order, not locale collation: the text (and so the index version) must
        // not depend on the order of the input or on the ICU version.
        text: `${prefix}${[...terms].sort(byCodeUnit).join(DOCUMENT_SEPARATOR)}`,
      });
    }
    return docs.sort((a, b) => byCodeUnit(a.symbolId, b.symbolId));
  };
}

function indexVersionOf(modelId: string, docs: Document[]): string {
  const hash = createHash('sha256')
    .update(JSON.stringify([INDEX_RECIPE, modelId, docs.map((d) => [d.symbolId, d.text])]))
    .digest('hex');
  return `${INDEX_RECIPE}-${hash.slice(0, 16)}`;
}

/**
 * Builds (or leaves alone, when up to date) the vector index of one set version for each
 * locale's registry language. The dimension comes from the model's output.
 */
export async function buildVectorIndex(args: {
  source: VectorCorpusSource;
  store: SymbolEmbeddingStore;
  embedder: EmbeddingProvider;
  set: SetRef;
  /** Locale tags in the registry; several tags of one language build once. */
  locales: string[];
  config: RetrievalConfig;
  now?: () => Date;
}): Promise<VectorBuildReport[]> {
  const { store, embedder, set, config } = args;
  const now = args.now ?? (() => new Date());
  const documents = await readDocuments(args.source, set);
  const modelId = embedder.modelId();
  const reports: VectorBuildReport[] = [];
  const seen = new Set<string>();
  for (const tag of args.locales) {
    const { locale, language } = registryLocale(tag);
    if (seen.has(locale)) continue;
    seen.add(locale);
    const docs = documents(language, config.embedding.documentPrefix);
    const indexVersion = indexVersionOf(modelId, docs);
    const base = { locale, modelId, indexVersion, symbols: docs.length };
    if (docs.length === 0) {
      reports.push({ ...base, dimensions: null, outcome: 'empty' });
      continue;
    }
    const existing = await store.findBuild(set.setId, set.setVersion, locale);
    if (existing?.modelId === modelId && existing.indexVersion === indexVersion) {
      reports.push({ ...base, dimensions: existing.dimensions, outcome: 'unchanged' });
      continue;
    }
    const vectors = await embedder.embed(docs.map((d) => d.text));
    const dimensions = vectors[0]?.length ?? 0;
    await store.replaceBuild(
      { ...set, locale, modelId, indexVersion, dimensions, builtAt: now() },
      docs.map((d, i) => ({ symbolId: d.symbolId, embedding: vectors[i] ?? [] })),
    );
    reports.push({ ...base, dimensions, outcome: 'built' });
  }
  return reports;
}

/** Opens the vector index of one set version. Reads the corpus once; checks the build per search. */
export async function openVectorIndex(args: {
  source: VectorCorpusSource;
  store: SymbolEmbeddingStore;
  embedder: EmbeddingProvider;
  set: SetRef;
  config: RetrievalConfig;
}): Promise<VectorIndex> {
  const { store, embedder, set, config } = args;
  const documents = await readDocuments(args.source, set);
  const prepared = new Map<string, { docs: Map<string, Document>; indexVersion: string }>();

  return {
    async search(query, opts = {}) {
      const limit = opts.limit ?? DEFAULT_LIMIT;
      if (!Number.isInteger(limit) || limit < 1) {
        throw new RangeError('limit must be a positive integer');
      }
      const { locale, language } = registryLocale(query.locale);
      const modelId = embedder.modelId();
      const key = JSON.stringify([language, modelId]);
      let entry = prepared.get(key);
      if (!entry) {
        const docs = documents(language, config.embedding.documentPrefix);
        entry = {
          docs: new Map(docs.map((d) => [d.symbolId, d])),
          indexVersion: indexVersionOf(modelId, docs),
        };
        prepared.set(key, entry);
      }
      if (entry.docs.size === 0) return [];

      const build = await store.findBuild(set.setId, set.setVersion, locale);
      if (!build) throw new VectorIndexStaleError('missing');
      if (build.modelId !== modelId) throw new VectorIndexStaleError('model-changed');
      if (build.indexVersion !== entry.indexVersion) {
        throw new VectorIndexStaleError('index-changed');
      }
      const [vector] = await embedder.embed([
        `${config.embedding.queryPrefix}${query.label.normalize('NFC')}`,
      ]);
      if (!vector || vector.length !== build.dimensions) {
        throw new VectorIndexStaleError('dimensions-changed');
      }
      // A rebuild between findBuild and nearest makes nearest find nothing for this index
      // version, so this search returns no vector candidates; the next search sees the
      // new build (or a stale error).
      const nearest = { ...set, locale, modelId, indexVersion: build.indexVersion, vector };
      const hits = await store.nearest({ ...nearest, limit });
      const found = new Set(hits.map((h) => h.symbolId));
      const extra = [...new Set(opts.alsoSymbolIds ?? [])].filter((id) => !found.has(id));
      if (extra.length > 0) {
        hits.push(...(await store.nearest({ ...nearest, limit: extra.length, symbolIds: extra })));
      }
      const candidates: VectorCandidate[] = [];
      for (const hit of hits) {
        const doc = entry.docs.get(hit.symbolId);
        if (!doc) continue;
        const similarity = Math.round(hit.similarity * 1e6) / 1e6;
        for (const conceptId of doc.conceptIds) {
          candidates.push({
            conceptId,
            symbol: { kind: 'set', ...set, symbolId: hit.symbolId },
            similarity,
          });
        }
      }
      const order = (a: VectorCandidate, b: VectorCandidate) =>
        b.similarity - a.similarity ||
        byCodeUnit(a.conceptId, b.conceptId) ||
        byCodeUnit(a.symbol.symbolId, b.symbol.symbolId);
      // The limit caps symbols (the store returns at most `limit`), not candidates: a symbol
      // mapped to two concepts gives both, so the hybrid ranking sees every concept.
      const extraSet = new Set(extra);
      const top = candidates.filter((c) => !extraSet.has(c.symbol.symbolId)).sort(order);
      const rest = candidates.filter((c) => extraSet.has(c.symbol.symbolId)).sort(order);
      return [...top, ...rest];
    },
  };
}
