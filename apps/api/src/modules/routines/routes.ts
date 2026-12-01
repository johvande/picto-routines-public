// Routine draft and symbol pick routes (S-22). The parent types a routine for one child; the
// draft pipeline (packages/llm harness plus packages/retrieval) returns a routine document
// with symbols chosen by retrieval only (LLM-01). A pick of one of the 3 candidates is
// remembered for the child (S-10, PIC-06). Every route runs the routine consent gate first
// (Origin, login, own child, consent: S20-6); the read route skips only the Origin check. Identity and locale come from the session only
// (S21-10, S10-8 c, S11-11). Nothing here logs: routine text and labels are user data
// (ANL-01). Errors answer with stable codes only, never an error message.
// S-23: the draft is stored as version 1, and every hand edit (an operation from edits.ts)
// is applied to the latest version and stored as the next one (DM-03).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { abortOnClose } from './abort-on-close.js';
import {
  RoutineUnreadableError,
  routineConsentGuard,
  routineReadGuard,
  type AuthService,
  type ChildProfileStore,
  type RoutineVersionStore,
} from '../accounts/index.js';
import {
  CONCEPT_ID,
  EditRefusedError,
  applyEdit,
  parseEdit,
  parseSetSymbol,
  type StoredRoutine,
  type StoredStep,
} from './edits.js';
import {
  registerRoutineLibraryRoutes,
  registerRoutineLibraryUnavailable,
} from './library-routes.js';
import {
  applyPatch,
  createProposalStore,
  parsePatch,
  patchDigest,
  stepsToResolve,
  type PatchProvenance,
  type ProposalStore,
  type ResolvedStepPort,
  type RoutinePatch,
} from './patches.js';

export const ROUTINE_DRAFTS_PATH = '/v1/children/:childId/routines/drafts';
export const CHILD_SYMBOL_PATH = '/v1/children/:childId/symbols/:conceptId';
export const ROUTINE_PATH = '/v1/children/:childId/routines/:routineId';
export const ROUTINE_VERSIONS_PATH = `${ROUTINE_PATH}/versions`;
/** Rasterised pages of the real PDF of the latest version (S-24, PDF-07): `?version=N`. */
export const ROUTINE_PREVIEW_PATH = `${ROUTINE_PATH}/preview`;
/** The stored PDF of the latest version (S-25): POST `{ version: N }`. */
export const ROUTINE_EXPORTS_PATH = `${ROUTINE_PATH}/exports`;

/**
 * S-30 edit by instruction (LLM-08): POST `{ baseVersion, instruction }` answers the model's
 * patch and the routine as it would be; nothing is stored, the instruction included.
 */
export const ROUTINE_PATCHES_PATH = `${ROUTINE_PATH}/patches`;
/** S-30: POST `{ baseVersion, patch }` stores the patched routine as the next version. */
export const ROUTINE_PATCH_APPLY_PATH = `${ROUTINE_PATCHES_PATH}/apply`;

const NO_STORE = 'private, no-store';

/** Same as MAX_INPUT_CHARS in packages/llm (the integration test keeps them equal). */
export const MAX_TEXT_CHARS = 4000;
/** Same as MAX_INSTRUCTION_CHARS in packages/llm (the integration test keeps them equal). */
export const MAX_INSTRUCTION_CHARS = 1000;

// The compiled API cannot import the packages/llm and packages/retrieval source (S05-11), so
// the pipeline is passed in and described here by shape.
// packages/retrieval/src/routine-drafts.integration.test.ts runs the real pipeline through
// these routes, which checks that the shapes fit.

export interface SetSymbolRefPort {
  setId: string;
  setVersion: string;
  symbolId: string;
}

type SymbolRefPort = ({ kind: 'set' } & SetSymbolRefPort) | { kind: string };

/**
 * The parts of a routine document (routine.schema.json) the route reads; the rest passes
 * through unchanged.
 */
export interface DraftRoutinePort {
  /** The routine's UUID; the draft is stored under it as version 1 (S-23). */
  id: string;
  steps: readonly {
    symbol: SymbolRefPort;
    match?: { candidates?: readonly { symbol: SymbolRefPort }[] };
  }[];
}

export interface DraftInputPort {
  userId: string;
  childId: string;
  locale: string;
  text: string;
  signal?: AbortSignal;
}

export interface DraftResultPort {
  routine: DraftRoutinePort;
  labelFlags: readonly unknown[];
}

/** `createRoutineDrafts` in packages/llm. Rejects with errors told apart by `name`. */
export interface RoutineDraftsPort {
  create(input: DraftInputPort): Promise<DraftResultPort>;
}

/**
 * `createRoutinePatches` in packages/llm (S-30). propose() asks the model for a patch on the
 * steps it is given; resolve() asks retrieval for the pictures of added or re-conceptualised
 * steps. Rejects with errors told apart by `name`, like the drafts port.
 */
export interface RoutinePatchesPort {
  propose(input: {
    userId: string;
    childId: string;
    locale: string;
    routine: {
      id: string;
      title: string;
      steps: { id: string; label: string; conceptId: string; time?: string }[];
    };
    instruction: string;
    signal?: AbortSignal;
  }): Promise<{ patch: unknown; labelFlags: readonly unknown[]; provenance: PatchProvenance }>;
  resolve(input: {
    userId: string;
    childId: string;
    locale: string;
    steps: { id: string; conceptId: string; label: string }[];
  }): Promise<ResolvedStepPort[]>;
}

export interface SymbolViewPort {
  /**
   * Display data per symbol, in the order given: the name for the accessible label (a
   * keyword in the locale) and the public image URL, or null when there is none.
   */
  describe(
    refs: SetSymbolRefPort[],
    locale: string,
  ): Promise<{ ref: SetSymbolRefPort; name: string; imageUrl: string | null }[]>;
}

/**
 * Whether a picture may go on a card: its set and version are enabled in this deployment
 * profile (the sets the picker offers), and in a release profile its use is also cleared
 * (PIC-07, PIC-08). `createPgSymbolUseCheck` in the API symbols module.
 */
export interface SymbolUsePort {
  usable(ref: SetSymbolRefPort): Promise<boolean>;
}

/**
 * `SymbolMemoryService.remember` and `check` in packages/retrieval (S-10). A child choice may
 * hold a symbol of another concept (ADR-0084); errors are told apart by `name`.
 */
export interface RememberPort {
  remember(choice: {
    accountId: string;
    childId: string;
    conceptId: string;
    symbol: SetSymbolRefPort;
    markAccountDefault?: boolean;
  }): Promise<void>;
  /**
   * The checks of remember() without writing (S23-10 b): UnknownSymbolError first, then, with
   * `markAccountDefault`, SymbolNotForConceptError for a known symbol that does not map to the
   * concept. The swap route relies on that order to tell same from other concept (S23b-0).
   */
  check(choice: {
    conceptId: string;
    symbol: SetSymbolRefPort;
    markAccountDefault?: boolean;
  }): Promise<void>;
}

/**
 * `createRoutinePreview` in packages/renderer (S-24, PDF-07): renders the stored document to
 * the real PDF and rasterises its first pages to PNG. Rejects with the renderer's errors,
 * told apart by `code` (`RenderError` and its subclasses).
 */
export interface RoutinePreviewPort {
  preview(document: Record<string, unknown>): Promise<{
    /** Pages of the whole PDF; `pages` may hold only the first ones. */
    pageCount: number;
    pages: Uint8Array[];
    warnings: readonly { code: string; stepId: string }[];
  }>;
}

/**
 * Render refusals the parent can act on (packages/renderer `RenderErrorCode`): the editor names
 * the fix. Any other failure (a template bug, a broken asset) is 500 `preview-failed`.
 */
export const PREVIEW_REFUSALS = [
  'unresolved-steps',
  'paper-too-small',
  'paper-size',
  'cards-per-page',
  'bw-not-allowed',
  'bw-unsupported-asset',
  'missing-glyphs',
  'footer-too-long',
  // Not a renderer code: the accounts module's photo reader (PhotoMissingError, S-26) says a
  // step's photo was deleted. The parent picks another picture for that step.
  'photo-missing',
] as const;

/**
 * `createRoutineExport` in packages/renderer (S-25): renders the stored document to the real
 * PDF, within a byte ceiling and a time limit. Rejects with the renderer's errors, told apart
 * by `code` (`RenderError`, `PdfTooLargeError`, `RenderTimeoutError`).
 */
export interface RoutineExportPort {
  render(document: Record<string, unknown>): Promise<{ pdf: Uint8Array; pageCount: number }>;
}

/** A stored PDF as the accounts module's PDF service answers it (`PdfView`). */
export interface StoredPdfPort {
  id: string;
  routineId: string;
  version: number;
  pageCount: number;
  byteSize: number;
  createdAt: string;
  url: string;
  expiresAt: string;
}

/** The accounts module's RoutinePdfService (S-25), by shape. */
export interface RoutinePdfsPort {
  find(key: PhotoKeyPort, routineId: string, version: number): Promise<StoredPdfPort | null>;
  save(
    key: PhotoKeyPort,
    input: { routineId: string; version: number; pdf: Uint8Array; pageCount: number },
  ): Promise<{ pdf: StoredPdfPort; created: boolean }>;
  /** Deletes the routine's stored PDFs, file then record (S-29); before the routine goes. */
  removeRoutinePdfs(key: PhotoKeyPort, routineId: string): Promise<number>;
}

/** Export refusals the parent can act on: the preview's, and a PDF over the byte ceiling. */
export const EXPORT_REFUSALS = [...PREVIEW_REFUSALS, 'pdf-too-large'] as const;

/** The logged-in parent's child. */
export interface PhotoKeyPort {
  accountId: string;
  childId: string;
}

/** The accounts module's PhotoService (S-26), by shape. */
export interface RoutinePhotosPort {
  /** True when the photo is one of this child's. */
  owns(key: PhotoKeyPort, photoId: string): Promise<boolean>;
  /** Short-lived signed URLs for the child's own photos among `photoIds`. */
  urls(key: PhotoKeyPort, photoIds: readonly string[]): Promise<{ photoId: string; url: string }[]>;
}

/** Symbol memory refusal to HTTP code; anything else is not a refusal. */
const MEMORY_REFUSALS: Record<string, string> = {
  SymbolNotForConceptError: 'symbol-not-for-concept',
  UnknownSymbolError: 'symbol-not-enabled',
};

const memoryRefusal = (error: unknown): string | undefined =>
  error instanceof Error && Object.hasOwn(MEMORY_REFUSALS, error.name)
    ? MEMORY_REFUSALS[error.name]
    : undefined;

export interface RoutineRoutesOptions {
  service: AuthService;
  children: ChildProfileStore;
  /** Public origin of the web app (PICTO_PUBLIC_URL). */
  publicUrl: string;
  /** True when the locale has `text: true` in config/locales.json. */
  textLocale: (locale: string) => boolean;
  drafts: RoutineDraftsPort;
  symbolViews: SymbolViewPort;
  memory: RememberPort;
  /** Checks the picture of a `swap`, an `add` or a pick before anything is stored. */
  symbolUse: SymbolUsePort;
  /** Every version of every routine (S-23): `Accounts.routineVersions`. */
  versions: RoutineVersionStore;
  /** The page previewer (S-24); without it the preview route answers 503. */
  preview?: RoutinePreviewPort;
  /**
   * The parent's photos (S-26): `Accounts.photos`. Without it a `set-photo` edit answers 503
   * and answers carry no photo URLs.
   */
  photos?: RoutinePhotosPort;
  /** The PDF renderer (S-25); without it or `pdfs` the export route answers 503. */
  exporter?: RoutineExportPort;
  /** Stored PDFs in the private bucket (S-25): `Accounts.pdfs`. */
  pdfs?: RoutinePdfsPort;
  /** Edit by instruction (S-30); without it both patch routes answer 503. */
  patches?: RoutinePatchesPort;
  /** Proposals awaiting apply (S-30); an in-memory store by default. */
  proposals?: ProposalStore;
}

/** Photo IDs of the steps, in first-use order. */
function photoIds(steps: readonly { symbol: SymbolRefPort }[]): string[] {
  const ids = new Set<string>();
  for (const step of steps) {
    const ref = step.symbol as Record<string, unknown>;
    if (ref['kind'] === 'photo' && typeof ref['photoId'] === 'string') ids.add(ref['photoId']);
  }
  return [...ids];
}

/** `?version=N` (one positive integer) and nothing else, or undefined. */
function previewVersion(query: unknown): number | undefined {
  if (!isObject(query) || !onlyKeys(query, ['version'])) return undefined;
  const raw = query['version'];
  if (typeof raw !== 'string' || !/^[1-9][0-9]{0,8}$/.test(raw)) return undefined;
  return Number(raw);
}

const refusalOf = (
  error: unknown,
  refusals: readonly string[] = PREVIEW_REFUSALS,
): string | undefined => {
  const code = isObject(error) ? error['code'] : undefined;
  return (refusals as readonly unknown[]).includes(code) ? (code as string) : undefined;
};

/** `{ version: N }` (one positive integer) and nothing else, or undefined. */
function exportVersion(body: unknown): number | undefined {
  if (!isObject(body) || !onlyKeys(body, ['version'])) return undefined;
  const { version } = body;
  return typeof version === 'number' && Number.isInteger(version) && version >= 1
    ? version
    : undefined;
}

/** Pipeline error name to HTTP status and code. Anything else is 500 `draft-failed`. */
const DRAFT_ERRORS: Record<string, [number, string]> = {
  LlmInputError: [400, 'invalid-text'],
  LlmQuotaExceededError: [429, 'llm-quota-exceeded'],
  LlmNoEligibleProviderError: [503, 'llm-unavailable'],
  LlmUnavailableError: [503, 'llm-unavailable'],
  LlmOutputInvalidError: [502, 'parse-failed'],
  RoutineAssemblyError: [502, 'parse-failed'],
  VectorIndexStaleError: [503, 'retrieval-unavailable'],
  NotEnoughCandidatesError: [503, 'retrieval-unavailable'],
  // The parent went away; the answer is not read.
  LlmAbortedError: [499, 'cancelled'],
};

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const onlyKeys = (v: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(v).every((key) => allowed.includes(key));

/** The routine text, or undefined when the body is not exactly `{ text }` within limits. */
function draftText(body: unknown): string | undefined {
  if (!isObject(body) || !onlyKeys(body, ['text']) || typeof body['text'] !== 'string') {
    return undefined;
  }
  const text = body['text'].normalize('NFC').trim();
  // Measured like the harness (UTF-16 units of the NFC, trimmed text).
  if (text === '' || text.length > MAX_TEXT_CHARS) return undefined;
  return text;
}

function pickInput(
  body: unknown,
): { symbol: SetSymbolRefPort; markAccountDefault: boolean } | undefined {
  if (!isObject(body) || !onlyKeys(body, ['symbol', 'markAccountDefault'])) return undefined;
  const { markAccountDefault } = body;
  if (markAccountDefault !== undefined && typeof markAccountDefault !== 'boolean') {
    return undefined;
  }
  const symbol = parseSetSymbol(body['symbol']);
  if (!symbol) return undefined;
  return { symbol, markAccountDefault: markAccountDefault ?? false };
}

const isBaseVersion = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1;

/**
 * `{ baseVersion, instruction }` and nothing else, the instruction NFC and trimmed within
 * limits (measured like the harness); undefined otherwise.
 */
function instructionInput(body: unknown) {
  if (!isObject(body) || !onlyKeys(body, ['baseVersion', 'instruction'])) return undefined;
  const { baseVersion, instruction: raw } = body;
  if (!isBaseVersion(baseVersion) || typeof raw !== 'string') return undefined;
  const instruction = raw.normalize('NFC').trim();
  if (instruction === '' || instruction.length > MAX_INSTRUCTION_CHARS) return undefined;
  return { baseVersion, instruction };
}

const PROPOSAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * `{ baseVersion, patch, proposalId }` with a routine-patch 1.0.0 document and the ID the
 * propose route answered; undefined otherwise.
 */
function applyInput(
  body: unknown,
): { baseVersion: number; patch: RoutinePatch; proposalId: string } | undefined {
  if (!isObject(body) || !onlyKeys(body, ['baseVersion', 'patch', 'proposalId'])) return undefined;
  const { baseVersion, proposalId } = body;
  const patch = parsePatch(body['patch']);
  if (!isBaseVersion(baseVersion) || !patch) return undefined;
  if (typeof proposalId !== 'string' || !PROPOSAL_ID.test(proposalId)) return undefined;
  return { baseVersion, patch, proposalId };
}

/** A pipeline error as HTTP status and body; `fallback` for anything unknown. */
function pipelineError(error: unknown, fallback: string): [number, Record<string, unknown>] {
  const name = error instanceof Error ? error.name : '';
  const mapped = Object.hasOwn(DRAFT_ERRORS, name) ? DRAFT_ERRORS[name] : undefined;
  if (!mapped) return [500, { error: fallback }];
  const [status, code] = mapped;
  if (code === 'llm-quota-exceeded') {
    const resetsAt = (error as { resetsAt?: unknown }).resetsAt;
    return [
      status,
      { error: code, resetsAt: resetsAt instanceof Date ? resetsAt.toISOString() : null },
    ];
  }
  return [status, { error: code }];
}

/** `{ baseVersion, edit }` and nothing else; undefined otherwise. */
function editInput(body: unknown) {
  if (!isObject(body) || !onlyKeys(body, ['baseVersion', 'edit'])) return undefined;
  const { baseVersion } = body;
  if (typeof baseVersion !== 'number' || !Number.isInteger(baseVersion) || baseVersion < 1) {
    return undefined;
  }
  const edit = parseEdit(body['edit']);
  return edit && { baseVersion, edit };
}

/**
 * Validate at the boundary (DB read of JSONB): the parts an edit reads must be there. The
 * rest of the document passes through as stored; the API cannot run the full schema check
 * (S05-11, open question S23-5).
 */
function isStoredRoutine(doc: unknown): doc is StoredRoutine {
  if (!isObject(doc) || typeof doc['id'] !== 'string' || typeof doc['locale'] !== 'string') {
    return false;
  }
  const steps = doc['steps'];
  return (
    Array.isArray(steps) &&
    steps.length > 0 &&
    (steps as unknown[]).every(
      (s) =>
        isObject(s) &&
        typeof s['id'] === 'string' &&
        typeof s['conceptId'] === 'string' &&
        typeof s['label'] === 'string' &&
        isObject(s['symbol']) &&
        typeof s['symbol']['kind'] === 'string',
    )
  );
}

/** Canonical BCP 47 case (`nl-be` to `nl-BE`), or undefined for an invalid tag. */
export function canonicalLocale(tag: string): string | undefined {
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch {
    return undefined;
  }
}

/** Every distinct set symbol of the steps and their candidates, in first-use order. */
function symbolRefs(
  steps: readonly { symbol: SymbolRefPort; match?: unknown }[],
): SetSymbolRefPort[] {
  const seen = new Map<string, SetSymbolRefPort>();
  const add = (ref: unknown) => {
    if (!isObject(ref) || ref['kind'] !== 'set') return;
    const ids = parseSetSymbol({
      setId: ref['setId'],
      setVersion: ref['setVersion'],
      symbolId: ref['symbolId'],
    });
    if (!ids) return;
    const key = JSON.stringify([ids.setId, ids.setVersion, ids.symbolId]);
    if (!seen.has(key)) seen.set(key, ids);
  };
  for (const step of steps) {
    add(step.symbol);
    const candidates = isObject(step.match) ? step.match['candidates'] : undefined;
    if (!Array.isArray(candidates)) continue;
    for (const candidate of candidates as unknown[]) {
      if (isObject(candidate)) add(candidate['symbol']);
    }
  }
  return [...seen.values()];
}

const paramsOf = (request: FastifyRequest) => request.params as Record<string, string>;

/** The step an edit names in the edited document; applyEdit has refused an unknown one. */
function stepOf(doc: StoredRoutine, stepId: string): StoredStep {
  const step = doc.steps.find((s) => s.id === stepId);
  if (!step) throw new Error('The edited step is missing');
  return step;
}

export function registerRoutineRoutes(app: FastifyInstance, options: RoutineRoutesOptions): void {
  const guard = routineConsentGuard(options.service, options.children, options.publicUrl);
  const proposals = options.proposals ?? createProposalStore();
  const readGuard = routineReadGuard(options.service, options.children);

  /** The guard has checked the login; read the session user again for the handler. */
  const sessionUser = async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await options.service.currentUser(request, reply);
    if (!user) await reply.code(401).send({ error: 'login-required' });
    return user ?? undefined;
  };

  /** Signed URLs for the photo steps (S-26); none without photo steps or the photo port. */
  const photoViews = async (key: PhotoKeyPort, steps: readonly { symbol: SymbolRefPort }[]) => {
    const ids = photoIds(steps);
    return ids.length > 0 && options.photos ? options.photos.urls(key, ids) : [];
  };

  /**
   * Names and image URLs for a stored routine. A failed view port must not hide a draft,
   * GET, edit or apply that already wrote the document. Each port fails on its own, so a
   * photo-signing miss keeps the symbol names and a describe miss keeps the photo URLs.
   * Propose describes on its own so a missing picture name fails closed (500, no proposal
   * stored).
   */
  const viewsOf = async (
    locale: string,
    steps: readonly { symbol: SymbolRefPort; match?: unknown }[],
    photoKey: PhotoKeyPort,
  ) => {
    const [symbols, photos] = await Promise.all([
      Promise.resolve()
        .then(() => options.symbolViews.describe(symbolRefs(steps), locale))
        .catch(() => []),
      photoViews(photoKey, steps).catch(() => []),
    ]);
    return { symbols, photos };
  };

  /** The child-memory entry of an `add`: the new step takes the concept the page sends. */
  const checkedAdd = async (conceptId: string, symbol: SetSymbolRefPort) => {
    await options.memory.check({ conceptId, symbol });
    return { conceptId, symbol };
  };

  /**
   * The child-memory entry of a `swap`, or undefined when nothing may be remembered. The key
   * is the step's concept, never the page's `conceptId`. match() reads child memory under the
   * model's concept hint only, so a picture of another concept is remembered only for a step
   * whose concept is that hint (S23b-0 option (c), ADR-0084); otherwise the entry would land
   * under a concept that is not read for this step, and show for other steps of that concept.
   * Throws the memory's refusals.
   */
  const checkedSwap = async (step: StoredStep, symbol: SetSymbolRefPort) => {
    const pick = { conceptId: step.conceptId, symbol };
    try {
      // The account default's concept check, without writing: it passes only when the symbol
      // maps to the step's concept, and refuses an unknown symbol first like a plain check.
      await options.memory.check({ ...pick, markAccountDefault: true });
      return pick;
    } catch (error) {
      if (!(error instanceof Error && error.name === 'SymbolNotForConceptError')) throw error;
    }
    return step.conceptFromHint === true ? pick : undefined;
  };

  app.post(ROUTINE_DRAFTS_PATH, { preHandler: guard }, async (request, reply) => {
    const user = await sessionUser(request, reply);
    if (!user) return reply;
    const locale = canonicalLocale(user.locale);
    if (locale === undefined || !options.textLocale(locale)) {
      return reply.code(409).send({ error: 'text-not-enabled' });
    }
    const text = draftText(request.body);
    if (text === undefined) return reply.code(400).send({ error: 'invalid-text' });

    // Stop the model calls when the parent goes away before the answer (S11-10).
    const signal = abortOnClose(request, reply);

    const childId = paramsOf(request)['childId'] ?? '';
    let draft: DraftResultPort;
    try {
      draft = await options.drafts.create({ userId: user.id, childId, locale, text, signal });
    } catch (error) {
      const [status, body] = pipelineError(error, 'draft-failed');
      return reply.code(status).send(body);
    }

    // The draft is version 1 of the routine (S-23, DM-03). A cancelled or failed draft stores
    // nothing (S22-8 c).
    const { routine, labelFlags } = draft;
    try {
      await options.versions.create(
        { accountId: user.id, childId, routineId: routine.id },
        routine as unknown as Record<string, unknown>,
      );
    } catch {
      return reply.code(500).send({ error: 'save-failed' });
    }
    const { symbols } = await viewsOf(locale, routine.steps, { accountId: user.id, childId });
    // A draft comes from retrieval only (LLM-01), so it has no photo steps.
    return reply.send({ routine, labelFlags, symbols, photos: [], version: 1 });
  });

  // The latest version, so a screen that lost an edit race shows what is stored (S-23). The
  // same guard as the other routes without the Origin check: a read changes nothing, and
  // browsers send no Origin on a same-origin GET. Login, own child and consent still apply.
  app.get(ROUTINE_PATH, { preHandler: readGuard }, async (request, reply) => {
    const user = await sessionUser(request, reply);
    if (!user) return reply;
    const { childId = '', routineId = '' } = paramsOf(request);
    let latest;
    try {
      latest = await options.versions.latest({ accountId: user.id, childId, routineId });
    } catch {
      return reply.code(500).send({ error: 'routine-unreadable' });
    }
    if (!latest) return reply.code(404).send({ error: 'routine-not-found' });
    if (!isStoredRoutine(latest.document)) {
      return reply.code(500).send({ error: 'routine-unreadable' });
    }
    const doc = latest.document;
    const { symbols, photos } = await viewsOf(doc.locale, doc.steps, {
      accountId: user.id,
      childId,
    });
    return reply.send({ routine: doc, labelFlags: [], symbols, photos, version: latest.version });
  });

  app.post(ROUTINE_VERSIONS_PATH, { preHandler: guard }, async (request, reply) => {
    const user = await sessionUser(request, reply);
    if (!user) return reply;
    const { childId = '', routineId = '' } = paramsOf(request);
    const input = editInput(request.body);
    if (!input) return reply.code(400).send({ error: 'invalid-edit' });
    const key = { accountId: user.id, childId, routineId };
    const { edit, baseVersion } = input;

    try {
      const latest = await options.versions.latest(key);
      if (!latest) return reply.code(404).send({ error: 'routine-not-found' });
      if (latest.version !== baseVersion) {
        return reply.code(409).send({ error: 'version-conflict', version: latest.version });
      }
      if (!isStoredRoutine(latest.document)) {
        return reply.code(500).send({ error: 'routine-unreadable' });
      }

      let next: StoredRoutine;
      try {
        next = applyEdit(latest.document, edit, new Date());
      } catch (error) {
        if (error instanceof EditRefusedError) return reply.code(422).send({ error: error.code });
        throw error;
      }

      // A chosen symbol must come from an enabled set version (cleared for use in a release
      // profile), like the picker offers. A hand-made request cannot store another one. Then
      // the symbol memory checks the symbol is known in its version (S10-8 b). It may map to
      // another concept: a swap keeps the step's concept (ADR-0084, PIC-06). Nothing is
      // remembered before the version is stored, so a lost version race leaves child memory
      // as it was (S23-10 b).
      let pick: { conceptId: string; symbol: SetSymbolRefPort } | undefined;
      if (edit.op === 'swap' || edit.op === 'add') {
        if (!(await options.symbolUse.usable(edit.symbol))) {
          return reply.code(422).send({ error: 'symbol-not-enabled' });
        }
        try {
          pick =
            edit.op === 'add'
              ? await checkedAdd(edit.conceptId, edit.symbol)
              : await checkedSwap(stepOf(next, edit.stepId), edit.symbol);
        } catch (error) {
          const refusal = memoryRefusal(error);
          if (refusal) return reply.code(422).send({ error: refusal });
          throw error;
        }
      }

      // A photo must be one this parent uploaded for this child (S-26). No symbol memory: a
      // photo is not a set symbol.
      if (edit.op === 'set-photo') {
        if (!options.photos) return reply.code(503).send({ error: 'photos-unavailable' });
        if (!(await options.photos.owns({ accountId: user.id, childId }, edit.photoId))) {
          return reply.code(422).send({ error: 'photo-not-found' });
        }
      }

      const version = await options.versions.append(key, baseVersion, next);
      if (version === 'not-found') return reply.code(404).send({ error: 'routine-not-found' });
      if (version === 'conflict') {
        const now = await options.versions.latest(key);
        return reply.code(409).send({ error: 'version-conflict', version: now?.version ?? null });
      }
      if (pick) {
        // The version is stored; a failed memory write does not undo it, and the parent's
        // edit stands. The next parse then uses retrieval as before for this concept.
        await options.memory
          .remember({ accountId: user.id, childId, ...pick })
          .catch(() => undefined);
      }
      const { symbols, photos } = await viewsOf(next.locale, next.steps, {
        accountId: user.id,
        childId,
      });
      return reply.code(201).send({ routine: next, labelFlags: [], symbols, photos, version });
    } catch (error) {
      // A fixed code only: an error message could hold a label (ANL-01).
      if (error instanceof RoutineUnreadableError) {
        return reply.code(500).send({ error: 'routine-unreadable' });
      }
      return reply.code(500).send({ error: 'save-failed' });
    }
  });

  // S-30 edit by instruction (LLM-08, ADR-0018): the model's patch on the latest version and
  // the routine as it would be, so the page shows the change as a diff before anything is
  // stored. The instruction is parent text: it goes to the model port only, is never stored,
  // logged or answered, and errors carry fixed codes (ANL-01). A change in the parent's name:
  // the consent guard with the Origin check, like an edit.
  app.post(ROUTINE_PATCHES_PATH, { preHandler: guard }, async (request, reply) => {
    const user = await sessionUser(request, reply);
    if (!user) return reply;
    const input = instructionInput(request.body);
    if (!input) return reply.code(400).send({ error: 'invalid-instruction' });
    const { patches } = options;
    if (!patches) return reply.code(503).send({ error: 'patches-unavailable' });
    const { childId = '', routineId = '' } = paramsOf(request);
    const key = { accountId: user.id, childId, routineId };
    const signal = abortOnClose(request, reply);

    let latest;
    try {
      latest = await options.versions.latest(key);
    } catch {
      return reply.code(500).send({ error: 'routine-unreadable' });
    }
    if (!latest) return reply.code(404).send({ error: 'routine-not-found' });
    if (latest.version !== input.baseVersion) {
      return reply.code(409).send({ error: 'version-conflict', version: latest.version });
    }
    const doc = latest.document;
    if (!isStoredRoutine(doc)) return reply.code(500).send({ error: 'routine-unreadable' });
    // Same rule as apply: pictures and labels follow the stored routine, not the account.
    const locale = canonicalLocale(doc.locale) ?? doc.locale;
    if (!options.textLocale(locale)) {
      return reply.code(409).send({ error: 'text-not-enabled' });
    }

    const pipeline = { userId: user.id, childId, locale };
    let proposed: StoredRoutine;
    let patch: RoutinePatch;
    let labelFlags: readonly unknown[];
    let provenance: PatchProvenance;
    try {
      const answer = await patches.propose({
        ...pipeline,
        routine: {
          id: doc.id,
          title: typeof doc['title'] === 'string' ? doc['title'] : '',
          steps: doc.steps.map((s) => ({
            id: s.id,
            label: s.label,
            conceptId: s.conceptId,
            ...(typeof s.time === 'string' && { time: s.time }),
          })),
        },
        instruction: input.instruction,
        signal,
      });
      // Model output already passed the patch schema in packages/llm; a patch that does not
      // fit this routine after all is a failed parse, not the parent's mistake.
      const parsed = parsePatch(answer.patch);
      if (!parsed) return reply.code(502).send({ error: 'parse-failed' });
      patch = parsed;
      labelFlags = answer.labelFlags;
      let steps;
      try {
        steps = stepsToResolve(doc, patch);
      } catch (error) {
        if (error instanceof EditRefusedError) {
          return reply.code(502).send({ error: 'parse-failed' });
        }
        throw error;
      }
      const resolved = await patches.resolve({ ...pipeline, steps });
      provenance = answer.provenance;
      proposed = applyPatch(doc, patch, resolved, provenance, new Date());
    } catch (error) {
      const [status, body] = pipelineError(error, 'patch-failed');
      return reply.code(status).send(body);
    }
    try {
      const symbols = await options.symbolViews.describe(symbolRefs(proposed.steps), locale);
      const photos = await photoViews({ accountId: user.id, childId }, proposed.steps);
      // Kept for the apply: IDs, a digest of the patch and where the model ran, no text.
      const proposalId = proposals.put({
        ...key,
        baseVersion: latest.version,
        digest: patchDigest(patch),
        provenance,
      });
      return reply.header('cache-control', NO_STORE).send({
        patch,
        proposalId,
        routine: proposed,
        labelFlags,
        symbols,
        photos,
        baseVersion: latest.version,
      });
    } catch {
      return reply.code(500).send({ error: 'patch-failed' });
    }
  });

  // S-30: the patch the parent saw as a diff, applied to the same version and stored as the
  // next one (append-only history, DM-03). Only a patch this server proposed for this routine
  // and version is stored (the proposal record holds its digest and the model's provenance,
  // so `leftEu` and the prompt are recorded, PRV-04); one apply per proposal. Retrieval
  // answers the pictures again for the same steps, so the stored routine is what the diff
  // showed unless child memory changed in between (S30-4). Nothing is remembered: a patch is
  // not a parent's pick (ADR-0084).
  app.post(ROUTINE_PATCH_APPLY_PATH, { preHandler: guard }, async (request, reply) => {
    const user = await sessionUser(request, reply);
    if (!user) return reply;
    const input = applyInput(request.body);
    if (!input) return reply.code(400).send({ error: 'invalid-patch' });
    const { patches } = options;
    if (!patches) return reply.code(503).send({ error: 'patches-unavailable' });
    const { childId = '', routineId = '' } = paramsOf(request);
    const key = { accountId: user.id, childId, routineId };
    const { baseVersion, patch, proposalId } = input;
    const proposal = proposals.find(proposalId, {
      ...key,
      baseVersion,
      digest: patchDigest(patch),
    });
    // Unknown, expired, used, another parent's or another patch: the parent asks again.
    if (!proposal) return reply.code(409).send({ error: 'proposal-expired' });

    try {
      const latest = await options.versions.latest(key);
      if (!latest) return reply.code(404).send({ error: 'routine-not-found' });
      if (latest.version !== baseVersion) {
        return reply.code(409).send({ error: 'version-conflict', version: latest.version });
      }
      if (!isStoredRoutine(latest.document)) {
        return reply.code(500).send({ error: 'routine-unreadable' });
      }
      const doc = latest.document;
      const locale = canonicalLocale(doc.locale) ?? doc.locale;
      if (!options.textLocale(locale)) {
        return reply.code(409).send({ error: 'text-not-enabled' });
      }

      let steps;
      try {
        steps = stepsToResolve(doc, patch);
      } catch (error) {
        if (error instanceof EditRefusedError) return reply.code(422).send({ error: error.code });
        throw error;
      }
      let resolved;
      try {
        resolved = await patches.resolve({ userId: user.id, childId, locale, steps });
      } catch (error) {
        const [status, body] = pipelineError(error, 'save-failed');
        return reply.code(status).send(body);
      }
      const next = applyPatch(doc, patch, resolved, proposal.provenance, new Date());

      const version = await options.versions.append(key, baseVersion, next);
      if (version === 'not-found') return reply.code(404).send({ error: 'routine-not-found' });
      if (version === 'conflict') {
        const now = await options.versions.latest(key);
        return reply.code(409).send({ error: 'version-conflict', version: now?.version ?? null });
      }
      proposals.remove(proposalId);
      const { symbols, photos } = await viewsOf(next.locale, next.steps, {
        accountId: user.id,
        childId,
      });
      return reply.code(201).send({ routine: next, labelFlags: [], symbols, photos, version });
    } catch (error) {
      // A fixed code only: an error message could hold a label (ANL-01).
      if (error instanceof RoutineUnreadableError) {
        return reply.code(500).send({ error: 'routine-unreadable' });
      }
      return reply.code(500).send({ error: 'save-failed' });
    }
  });

  // S-24: pages of the real PDF of the stored version (PDF-07), so the preview is what prints.
  // Only the latest version, the one the editor shows; an older one answers 409 with the
  // latest, like an edit. A read: the guard without the Origin check, like the GET above.
  app.get(ROUTINE_PREVIEW_PATH, { preHandler: readGuard }, async (request, reply) => {
    const user = await sessionUser(request, reply);
    if (!user) return reply;
    const version = previewVersion(request.query);
    if (version === undefined) return reply.code(400).send({ error: 'invalid-version' });
    const { childId = '', routineId = '' } = paramsOf(request);
    let latest;
    try {
      latest = await options.versions.latest({ accountId: user.id, childId, routineId });
    } catch {
      return reply.code(500).send({ error: 'routine-unreadable' });
    }
    if (!latest) return reply.code(404).send({ error: 'routine-not-found' });
    if (latest.version !== version) {
      return reply.code(409).send({ error: 'version-conflict', version: latest.version });
    }
    if (!options.preview) return reply.code(503).send({ error: 'preview-unavailable' });
    try {
      const out = await options.preview.preview(latest.document);
      return reply.header('cache-control', 'private, no-store').send({
        version,
        pageCount: out.pageCount,
        pages: out.pages.map((png) => Buffer.from(png).toString('base64')),
        warnings: out.warnings.map((w) => ({ code: w.code, stepId: w.stepId })),
      });
    } catch (error) {
      // A fixed code only: a render error message could hold a label (ANL-01).
      const reason = refusalOf(error);
      if (reason) return reply.code(422).send({ error: 'render-refused', reason });
      if (isObject(error) && error['code'] === 'render-timeout') {
        return reply.code(503).send({ error: 'render-timeout' });
      }
      return reply.code(500).send({ error: 'preview-failed' });
    }
  });

  // S-25: the PDF of the stored version, kept in the private bucket and answered as a signed
  // URL the web app downloads (and keeps on the device for offline reprints, OFF-01). Only the
  // latest version, like the preview, so the PDF is what the editor shows. One PDF per version:
  // the renderer is deterministic (PDF-01), so a stored one is answered without rendering. A
  // change in the parent's name: the routine consent guard with the Origin check, like an edit.
  app.post(ROUTINE_EXPORTS_PATH, { preHandler: guard }, async (request, reply) => {
    const user = await sessionUser(request, reply);
    if (!user) return reply;
    const version = exportVersion(request.body);
    if (version === undefined) return reply.code(400).send({ error: 'invalid-version' });
    const { childId = '', routineId = '' } = paramsOf(request);
    const key = { accountId: user.id, childId };
    let latest;
    try {
      latest = await options.versions.latest({ ...key, routineId });
    } catch {
      return reply.code(500).send({ error: 'routine-unreadable' });
    }
    if (!latest) return reply.code(404).send({ error: 'routine-not-found' });
    if (latest.version !== version) {
      return reply.code(409).send({ error: 'version-conflict', version: latest.version });
    }
    const { exporter, pdfs } = options;
    if (!exporter || !pdfs) return reply.code(503).send({ error: 'export-unavailable' });
    try {
      const stored = await pdfs.find(key, routineId, version);
      if (stored) return reply.header('cache-control', NO_STORE).send({ pdf: stored });
      const { pdf, pageCount } = await exporter.render(latest.document);
      const saved = await pdfs.save(key, { routineId, version, pdf, pageCount });
      return reply
        .code(saved.created ? 201 : 200)
        .header('cache-control', NO_STORE)
        .send({ pdf: saved.pdf });
    } catch (error) {
      // Fixed codes only: a render or bucket error message could hold a label (ANL-01).
      const reason = refusalOf(error, EXPORT_REFUSALS);
      if (reason) return reply.code(422).send({ error: 'render-refused', reason });
      if (isObject(error) && error['code'] === 'render-timeout') {
        return reply.code(503).send({ error: 'render-timeout' });
      }
      return reply.code(500).send({ error: 'export-failed' });
    }
  });

  app.put(CHILD_SYMBOL_PATH, { preHandler: guard }, async (request, reply) => {
    const user = await sessionUser(request, reply);
    if (!user) return reply;
    const { childId = '', conceptId = '' } = paramsOf(request);
    const input = pickInput(request.body);
    if (!CONCEPT_ID.test(conceptId) || !input) {
      return reply.code(400).send({ error: 'invalid-pick' });
    }
    try {
      // The concept check no longer guards a pick (ADR-0084), so the enabled-set and licence
      // check runs first, as for a swap. Then through remember() only: it refuses an unknown
      // symbol, and one of another concept for the account default (S10-8 b).
      if (!(await options.symbolUse.usable(input.symbol))) {
        return reply.code(422).send({ error: 'symbol-not-enabled' });
      }
      await options.memory.remember({
        accountId: user.id,
        childId,
        conceptId,
        symbol: input.symbol,
        markAccountDefault: input.markAccountDefault,
      });
      return reply.code(204).send();
    } catch (error) {
      const refusal = memoryRefusal(error);
      if (refusal) return reply.code(422).send({ error: refusal });
      return reply.code(500).send({ error: 'pick-failed' });
    }
  });

  // S-29: the child's saved routines, history, restore and named snapshots.
  registerRoutineLibraryRoutes(app, options);
}

/** Without the pipeline wired both routes answer 503, like STT without its pipeline. */
export function registerRoutinesUnavailable(app: FastifyInstance): void {
  const unavailable = (_request: FastifyRequest, reply: FastifyReply) =>
    reply.code(503).send({ error: 'routines-unavailable' });
  app.post(ROUTINE_DRAFTS_PATH, unavailable);
  app.put(CHILD_SYMBOL_PATH, unavailable);
  app.post(ROUTINE_VERSIONS_PATH, unavailable);
  app.get(ROUTINE_PATH, unavailable);
  app.get(ROUTINE_PREVIEW_PATH, unavailable);
  app.post(ROUTINE_EXPORTS_PATH, unavailable);
  app.post(ROUTINE_PATCHES_PATH, unavailable);
  app.post(ROUTINE_PATCH_APPLY_PATH, unavailable);
  registerRoutineLibraryUnavailable(app);
}
