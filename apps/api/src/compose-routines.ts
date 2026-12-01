// Builds the routines module for server.ts (S22-2, S24-2, S25-1, S29-6, S30-6, S26-6): routine
// drafts, edits, picks, list and history, preview, export and edit by instruction. It needs
// login (accounts, which needs the database) and the private bucket (stored PDFs and photos);
// without them it builds nothing and the routes keep answering 503 routines-unavailable.
// routines-pipeline.ts builds the pipeline (packages/llm, packages/retrieval,
// packages/renderer); server.ts imports it like any module, so an import that fails stops the
// server at start (W-1).
import type pg from 'pg';
import type { Accounts } from './modules/accounts/index.js';
import type { GateClearance } from './modules/llm/index.js';
import { createProposalStore } from './modules/routines/index.js';
import type {
  RememberPort,
  RoutineDraftsPort,
  RoutineExportPort,
  RoutinePatchesPort,
  RoutinePreviewPort,
  RoutineRoutesOptions,
  SymbolUsePort,
  SymbolViewPort,
} from './modules/routines/index.js';
import type { EnabledSet } from './modules/symbols/index.js';
import type { ModelServerConfig, S3Config } from './config.js';

/** What the routines module takes from packages/llm, packages/retrieval and packages/renderer. */
export interface RoutinesPipeline {
  drafts: RoutineDraftsPort;
  patches: RoutinePatchesPort;
  symbolViews: SymbolViewPort;
  memory: RememberPort;
  preview: RoutinePreviewPort;
  exporter: RoutineExportPort;
  /**
   * Deletes the account's entries from the pipeline's in-process caches (the harness parse and
   * patch caches, S12-5); called after an account deletion (S-33).
   */
  purgeAccount?: (accountId: string) => void;
}

export interface RoutinesPipelineInputs {
  /** selectProviders(profile, PICTO_LLM_PROVIDERS_CONFIG), the file loadProviders gated. */
  providersConfigPath: string;
  /** loadProviders(...).clearance: no hosted fallback runs without it (S13-14). */
  clearance: GateClearance;
  /** `personalAiKeys`: a parent's own AI key (ADR-0089); optional for tests. */
  accounts: Pick<Accounts, 'symbolChoices' | 'nonEuOptIns'> &
    Partial<Pick<Accounts, 'personalAiKeys'>>;
  /** accounts.photos.renderAsset: the renderer's photo reader (S26-6). */
  photo: (photoId: string) => Promise<{ format: 'png' | 'jpg'; bytes: Uint8Array }>;
  /** The symbol tables and their embeddings (BE-04). */
  pool: pg.Pool;
  s3: S3Config;
  /** The symbol set drafts are matched against: the profile's first enabled set. */
  set: EnabledSet;
  /** PICTO_EMBEDDINGS_*; without it every draft answers 503 retrieval-unavailable. */
  embeddings: ModelServerConfig | undefined;
  /** IDs and fixed text only (ANL-01). */
  log: (line: string) => void;
  /** LLM calls per quota window across all accounts (SEC-4). */
  llmTotalMax: number;
}

export type RoutinesPipelineFactory = (inputs: RoutinesPipelineInputs) => Promise<RoutinesPipeline>;

/**
 * Pipeline start errors that mean a broken config file (providers, prompts, concept list,
 * retrieval config): the server stops, like a broken providers config at boot (S-13). Any
 * other start error (for example the database not reachable) leaves the routines off (W-3).
 */
export const PIPELINE_CONFIG_ERRORS: readonly string[] = [
  'LlmConfigError',
  'PromptError',
  'VocabularyError',
  'RetrievalConfigError',
];

export const isPipelineConfigError = (error: unknown): boolean =>
  error instanceof Error && PIPELINE_CONFIG_ERRORS.includes(error.name);

export interface ComposeRoutinesInput {
  accounts: Accounts | undefined;
  /** PICTO_PUBLIC_URL; login has one whenever accounts exist. */
  publicUrl: string | undefined;
  textLocale: (locale: string) => boolean;
  symbolUse: SymbolUsePort;
  /** Builds the pipeline; called only when login and the private bucket are there. */
  pipeline: (photo: RoutinesPipelineInputs['photo']) => Promise<RoutinesPipeline | undefined>;
  log: (line: string) => void;
}

/** The routines module's options, or undefined (routes answer 503) when an input is missing. */
export async function composeRoutines(
  input: ComposeRoutinesInput,
): Promise<RoutineRoutesOptions | undefined> {
  const { accounts, publicUrl, log } = input;
  if (!accounts || !publicUrl) {
    log('api: routines are off (needs login: PICTO_AUTH_SECRET and PICTO_DATABASE_URL)');
    return undefined;
  }
  const { photos, pdfs } = accounts;
  if (!photos || !pdfs) {
    log('api: routines are off (needs the private bucket: PICTO_S3_*)');
    return undefined;
  }
  const pipeline = await input.pipeline((photoId) => photos.renderAsset(photoId));
  if (!pipeline) return undefined;
  const { purgeAccount, ...ports } = pipeline;
  // Edit proposals (S30-11) hold account IDs; account deletion purges them together with the
  // harness caches (S-33).
  const proposals = createProposalStore();
  accounts.dataRights.onAccountDeleted((accountId) => {
    proposals.purgeAccount(accountId);
    purgeAccount?.(accountId);
  });
  return {
    service: accounts.service,
    children: accounts.children,
    publicUrl,
    textLocale: input.textLocale,
    symbolUse: input.symbolUse,
    versions: accounts.routineVersions,
    // A routine delete removes its stored PDFs first (S29-6).
    pdfs,
    photos,
    proposals,
    ...ports,
  };
}
