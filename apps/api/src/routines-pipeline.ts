// The routines pipeline for server.ts (S22-2, S24-2, S25-1, S30-6): the LLM router and harness
// (packages/llm), the retriever with child symbol memory (packages/retrieval) and the renderer
// (packages/renderer), imported by server.ts. Under tsx and Vitest the packages load from their
// source, from dist/ in the compiled build (W-1). Nothing here logs routine content: LLM log records carry IDs and timings only (ANL-01).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cldrLocaleFormats } from '@picto/i18n';
import {
  LLM_CALL_LOG_KEYS,
  LLM_SKIP_LOG_KEYS,
  type LlmLogRecord,
  type ParseCache,
  createInMemoryParseCache,
  type QuotaStore,
  createLlmRouter,
  createPersonalProvider,
  createProvidersFromConfig,
  createRoutineDrafts,
  createRoutinePatcher,
  createRoutinePatches,
  createStepParser,
  parseProvidersConfig,
  routeTargets,
  vocabularyFromConceptList,
} from '@picto/llm';
import { createRenderer, createRoutineExport, createRoutinePreview } from '@picto/renderer';
import {
  VectorIndexStaleError,
  buildKeywordIndex,
  createRetriever,
  createSelfHostedEmbedder,
  createSymbolMemory,
  loadRetrievalConfig,
  openVectorIndex,
  type EmbeddingProvider,
} from '@picto/retrieval';
import {
  PgSymbolEmbeddingStore,
  PgSymbolRepository,
  createSymbolLibrary,
  type SymbolEmbeddingStore,
  type SymbolRepository,
} from '@picto/symbols';
import type {
  RoutinesPipeline,
  RoutinesPipelineFactory,
  RoutinesPipelineInputs,
} from './compose-routines.js';
import { createPgQuotaStore } from './modules/entitlements/index.js';
import { createS3SymbolAssets, keywordsFor } from './modules/symbols/index.js';

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');

/**
 * The concept vocabulary of the harness: the MVP concept list shared with the evals and the
 * imports (PIC-03), read by path like the providers register (open question W-2).
 */
export const CONCEPT_LIST_PATH = join(REPO_ROOT, 'evals', 'concepts', 'mvp-concepts.json');

const LLM_LOG_KEYS: ReadonlySet<string> = new Set([...LLM_CALL_LOG_KEYS, ...LLM_SKIP_LOG_KEYS]);

/** One router log record as a line: the listed ID and timing keys only, whatever else it has (ANL-01). */
export function llmLogLine(record: LlmLogRecord): string {
  const listed = Object.entries(record).filter(([key]) => LLM_LOG_KEYS.has(key));
  return `api: llm ${JSON.stringify(Object.fromEntries(listed))}`;
}

/**
 * Without PICTO_EMBEDDINGS_BASE_URL no vector index can match: every search is refused as
 * stale, so drafts answer 503 retrieval-unavailable instead of a keyword-only guess (S09-11).
 */
const notConfiguredEmbedder: EmbeddingProvider = {
  id: 'self-hosted',
  region: 'eu',
  modelId: () => 'not-configured',
  embed: () => Promise.reject(new VectorIndexStaleError('missing')),
};

/** Test doubles for the parts that need PostgreSQL, S3 or the embedding model. */
export interface PipelineOverrides {
  repo?: SymbolRepository;
  embeddingStore?: SymbolEmbeddingStore;
  embedder?: EmbeddingProvider;
  symbolAsset?: (path: string) => Promise<Uint8Array>;
  parseCache?: ParseCache;
  patchCache?: ParseCache;
  quota?: QuotaStore;
}

export async function buildRoutinesPipeline(
  inputs: RoutinesPipelineInputs,
  overrides: PipelineOverrides = {},
): Promise<RoutinesPipeline> {
  const { clearance, log, set } = inputs;
  const { personalAiKeys } = inputs.accounts;

  // LLM router (LLM-02): the file loadProviders gated at boot, with its clearance, so no
  // hosted fallback runs without a cleared register row (S13-8, S13-14).
  const providersJson = JSON.parse(await readFile(inputs.providersConfigPath, 'utf8')) as unknown;
  const config = parseProvidersConfig(providersJson, { registerHosts: clearance.hosts });
  // S11-1, SEC-4: quota counts live in PostgreSQL (entitlements module), per account and in
  // total. S11-10: a total request deadline still needs a config key.
  log('api: LLM quota counts are in the database (S11-1); no total request deadline (S11-10)');
  const router = createLlmRouter({
    config,
    providers: createProvidersFromConfig(config, { clearance }),
    quota:
      overrides.quota ??
      createPgQuotaStore({
        pool: inputs.pool,
        limits: config.quota,
        totals: { llm: inputs.llmTotalMax },
      }),
    optIns: inputs.accounts.nonEuOptIns,
    logger: { log: (record) => log(llmLogLine(record)) },
    clearance,
    // ADR-0089: the parent's own key (Claude, Grok or Gemini), read live per call. The reader
    // answers null unless the non-EU opt-in is on; the router checks the opt-in again.
    ...(personalAiKeys && {
      personal: {
        async personalProvider(userId: string) {
          const own = await personalAiKeys.personalKey(userId);
          return own && createPersonalProvider(own.provider, own.key, own.model);
        },
      },
    }),
  });
  const vocabulary = vocabularyFromConceptList(
    JSON.parse(await readFile(CONCEPT_LIST_PATH, 'utf8')) as unknown,
  );
  const harness = {
    router,
    targets: (locale: string) => routeTargets(config, locale),
    seed: config.seed,
    vocabulary,
  };
  const parseCache = overrides.parseCache ?? createInMemoryParseCache();
  const patchCache = overrides.patchCache ?? createInMemoryParseCache();
  const parser = createStepParser({ ...harness, cache: parseCache });
  const patcher = createRoutinePatcher({ ...harness, cache: patchCache });

  // Retrieval (PIC-04, PIC-06): child memory first, then hybrid search on the enabled set.
  const repo = overrides.repo ?? new PgSymbolRepository(inputs.pool);
  const library = createSymbolLibrary(repo);
  const retrievalConfig = await loadRetrievalConfig();
  const embedder =
    overrides.embedder ??
    (inputs.embeddings
      ? createSelfHostedEmbedder({
          baseUrl: inputs.embeddings.baseUrl,
          model: inputs.embeddings.model,
        })
      : notConfiguredEmbedder);
  if (!inputs.embeddings && !overrides.embedder) {
    log('api: drafts answer retrieval-unavailable (needs PICTO_EMBEDDINGS_BASE_URL)');
  }
  const memory = createSymbolMemory({ store: inputs.accounts.symbolChoices, symbols: library });
  const retriever = createRetriever({
    set,
    keyword: await buildKeywordIndex(repo, set),
    vectors: await openVectorIndex({
      source: repo,
      store: overrides.embeddingStore ?? new PgSymbolEmbeddingStore(inputs.pool),
      embedder,
      set,
      config: retrievalConfig,
    }),
    config: retrievalConfig,
    memory,
  });

  // Renderer (PDF-01): symbol images from the symbol bucket, photos from the private bucket.
  const renderer = createRenderer({
    symbols: library,
    assets: {
      symbolAsset: overrides.symbolAsset ?? createS3SymbolAssets(inputs.s3).symbolAsset,
      photo: inputs.photo,
    },
  });

  return {
    drafts: createRoutineDrafts({
      parser,
      matcher: retriever,
      setId: set.setId,
      paper: (locale) => ({ size: cldrLocaleFormats(locale).paperSize, orientation: 'portrait' }),
    }),
    patches: createRoutinePatches({ patcher, matcher: retriever, setId: set.setId }),
    // S22-4: no public symbol URL yet, so the name only: the first keyword in the locale (exact
    // tag, then the language, as the picker), else the symbol ID (W-11).
    symbolViews: {
      async describe(refs, locale) {
        return Promise.all(
          refs.map(async (ref) => {
            const record = await library.get(ref);
            const name = keywordsFor(record.keywords, locale)[0] ?? ref.symbolId;
            return { ref, name, imageUrl: null };
          }),
        );
      },
    },
    memory,
    preview: createRoutinePreview({ renderer }),
    exporter: createRoutineExport({ renderer }),
    // Account deletion (S-33): both harness caches are keyed by account (S12-5).
    purgeAccount: (accountId) => {
      parseCache.purgeAccount(accountId);
      patchCache.purgeAccount(accountId);
    },
  };
}

buildRoutinesPipeline satisfies RoutinesPipelineFactory;
