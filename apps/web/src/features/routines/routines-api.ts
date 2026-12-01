// Client for the routine routes of the API routines module (S-22). Answers are checked here,
// at the boundary. Only the routine text is sent: the account, its locale and the child's
// ownership come from the session on the server (S21-10, S10-8 c).
import { CHILDREN_URL } from '../children/children-api';
import { safePhotoUrl } from './photos-api';

export interface SetSymbol {
  setId: string;
  setVersion: string;
  symbolId: string;
}

/**
 * A set symbol, the parent's own photo (S-26), an unresolved step, or another kind shown
 * without image.
 */
export type StepSymbol =
  | ({ kind: 'set' } & SetSymbol)
  | { kind: 'photo'; photoId: string }
  | { kind: 'unresolved' }
  | { kind: 'other' };

export interface Candidate {
  conceptId: string;
  symbol: SetSymbol;
}

export interface DraftStep {
  id: string;
  conceptId: string;
  label: string;
  /** HH:MM, 24 h, or null. */
  time: string | null;
  symbol: StepSymbol;
  /** How the symbol was found (routine.schema.json `match.method`). */
  method: string;
  /** Exactly 3 when the step is unresolved, else empty. */
  candidates: Candidate[];
  /** The label check flagged this label (S-12); the parent should look at it. */
  flagged: boolean;
  /** A done box prints on this card: the step's own choice, else the layout's default. */
  doneBox: boolean;
  /** An extra copy of this card prints, to place where the activity happens. */
  locationCopy: boolean;
}

export interface SymbolView {
  /** Name in the account language, for the accessible label of a candidate. */
  name: string;
  imageUrl: string | null;
}

/** routine.schema.json `layout.template` (PDF-02), in the order the picker offers them. */
export const TEMPLATES = ['vertical-strip', 'horizontal-row', 'cut-out-cards', 'now-next'] as const;
export type Template = (typeof TEMPLATES)[number];

export type Orientation = 'portrait' | 'landscape';
export type PresetSize = 'A4' | 'Letter' | 'A5';

/** routine.schema.json `$defs.paper`. */
export type Paper =
  | { size: PresetSize; orientation: Orientation }
  | { size: 'custom'; widthMm: number; heightMm: number; orientation?: Orientation };

/** routine.schema.json `layout.options`, the ones the picker sets. */
export interface LayoutOptions {
  doneBox?: boolean;
  doneArea?: boolean;
  howToPage?: boolean;
  cutLines?: boolean;
  showTimes?: boolean;
  showLabels?: boolean;
  printNotes?: boolean;
  colourMode?: 'colour' | 'bw';
  cardsPerPage?: number;
}

/**
 * The parent's layout choice (S-24): the body of a `set-layout` edit. `direction` and
 * `templateVersion` stay as the server stored them.
 */
export interface LayoutChoice {
  template: Template;
  paper: Paper;
  options: LayoutOptions;
}

/** routine.schema.json custom paper limits per side (PDF-05). */
export const PAPER_MM = { min: 50, max: 1000 } as const;

export interface Draft {
  /** The routine document's ID; an edit answer is applied only to the draft it was made on. */
  id: string;
  /** The stored version this screen shows (S-23); the next edit is made on it. */
  version: number;
  title: string;
  /** The label check flagged the title (S-12). */
  titleFlagged: boolean;
  locale: string;
  steps: DraftStep[];
  /** Display data per symbol, keyed by symbolKey(). */
  symbols: Record<string, SymbolView>;
  /** Signed, short-lived URL per photo ID of the photo steps (S-26). */
  photos: Record<string, string>;
  /** The stored layout, or null when the answer has none the picker understands. */
  layout: LayoutChoice | null;
  /** The routine document as the API returned it, for the later editor stories (S-24). */
  routine: unknown;
}

export type DraftError =
  | 'invalid-text'
  | 'login-required'
  | 'consent-required'
  | 'not-found'
  | 'text-not-enabled'
  | 'quota-exceeded'
  | 'parse-failed'
  | 'unavailable'
  | 'failed';

export type DraftResult = { draft: Draft } | { error: DraftError };

export const symbolKey = (ref: SetSymbol): string =>
  JSON.stringify([ref.setId, ref.setVersion, ref.symbolId]);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isString = (v: unknown): v is string => typeof v === 'string';

function setSymbol(raw: unknown): SetSymbol | undefined {
  if (!isObject(raw)) return undefined;
  const { setId, setVersion, symbolId } = raw;
  if (!isString(setId) || !isString(setVersion) || !isString(symbolId)) return undefined;
  return { setId, setVersion, symbolId };
}

class MalformedError extends Error {
  constructor() {
    super('routines: malformed response');
  }
}

function stepSymbol(raw: unknown): StepSymbol {
  if (!isObject(raw) || !isString(raw['kind'])) throw new MalformedError();
  if (raw['kind'] === 'unresolved') return { kind: 'unresolved' };
  if (raw['kind'] === 'photo') {
    if (!isString(raw['photoId'])) throw new MalformedError();
    return { kind: 'photo', photoId: raw['photoId'] };
  }
  if (raw['kind'] !== 'set') return { kind: 'other' };
  const ref = setSymbol(raw);
  if (!ref) throw new MalformedError();
  return { kind: 'set', ...ref };
}

/** routine.schema.json `$defs.time`: HH:MM, 24 h. */
const STEP_TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/**
 * The image URL when it is safe as an img src: https, or the app's own origin (a relative
 * path resolves against it). Any other scheme (javascript:, data:, plain http elsewhere) or
 * an unparsable URL gives null, and the step shows the symbol name only.
 */
export function safeImageUrl(
  raw: string,
  origin: string | undefined = globalThis.location?.origin,
): string | null {
  let url: URL;
  try {
    url = origin === undefined ? new URL(raw) : new URL(raw, origin);
  } catch {
    return null;
  }
  return url.protocol === 'https:' || url.origin === origin ? url.href : null;
}

function parseStep(raw: unknown, flagged: ReadonlySet<string>, defaultDoneBox: boolean): DraftStep {
  if (!isObject(raw)) throw new MalformedError();
  const { id, conceptId, label, time, match, doneBox, locationCopy } = raw;
  if (!isString(id) || !isString(conceptId) || !isString(label)) throw new MalformedError();
  if (time !== undefined && !isString(time)) throw new MalformedError();
  const method = isObject(match) && isString(match['method']) ? match['method'] : 'unknown';
  const rawCandidates = isObject(match) ? match['candidates'] : undefined;
  const candidates: Candidate[] = [];
  if (Array.isArray(rawCandidates)) {
    for (const c of rawCandidates as unknown[]) {
      const symbol = isObject(c) ? setSymbol(c['symbol']) : undefined;
      if (!isObject(c) || !isString(c['conceptId']) || !symbol) throw new MalformedError();
      candidates.push({ conceptId: c['conceptId'], symbol });
    }
  }
  return {
    id,
    conceptId,
    label,
    // Same rule as routine.schema.json `time`; anything else is shown as no time.
    time: time !== undefined && STEP_TIME.test(time) ? time : null,
    symbol: stepSymbol(raw['symbol']),
    method,
    candidates,
    flagged: flagged.has(id),
    doneBox: typeof doneBox === 'boolean' ? doneBox : defaultDoneBox,
    locationCopy: locationCopy === true,
  };
}

const isSide = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= PAPER_MM.min && v <= PAPER_MM.max;
const isOrientation = (v: unknown): v is Orientation => v === 'portrait' || v === 'landscape';

function parsePaper(raw: unknown): Paper | null {
  if (!isObject(raw)) return null;
  const { size, orientation, widthMm, heightMm } = raw;
  if (size === 'A4' || size === 'Letter' || size === 'A5') {
    return isOrientation(orientation) ? { size, orientation } : null;
  }
  if (size !== 'custom' || !isSide(widthMm) || !isSide(heightMm)) return null;
  if (orientation === undefined) return { size, widthMm, heightMm };
  return isOrientation(orientation) ? { size, widthMm, heightMm, orientation } : null;
}

const FLAGS = [
  'doneBox',
  'doneArea',
  'howToPage',
  'cutLines',
  'showTimes',
  'showLabels',
  'printNotes',
] as const;

function parseOptions(raw: unknown): LayoutOptions | null {
  if (raw === undefined) return {};
  if (!isObject(raw)) return null;
  const options: LayoutOptions = {};
  for (const [key, value] of Object.entries(raw)) {
    if ((FLAGS as readonly string[]).includes(key) && typeof value === 'boolean') {
      options[key as (typeof FLAGS)[number]] = value;
    } else if (key === 'colourMode' && (value === 'colour' || value === 'bw')) {
      options.colourMode = value;
    } else if (key === 'cardsPerPage' && Number.isInteger(value)) {
      options.cardsPerPage = value as number;
    } else {
      return null;
    }
  }
  return options;
}

/** The stored layout as the picker shows it; null for anything it cannot show faithfully. */
function parseLayout(raw: unknown): LayoutChoice | null {
  if (!isObject(raw)) return null;
  const template = raw['template'];
  if (!(TEMPLATES as readonly unknown[]).includes(template)) return null;
  const paper = parsePaper(raw['paper']);
  const options = parseOptions(raw['options']);
  return paper && options ? { template: template as Template, paper, options } : null;
}

/** routine.schema.json `layout.options.doneBox` (default false). */
function layoutDoneBox(layout: unknown): boolean {
  const options = isObject(layout) ? layout['options'] : undefined;
  return isObject(options) && options['doneBox'] === true;
}

function parseDraft(body: unknown): Draft {
  if (!isObject(body) || !isObject(body['routine'])) throw new MalformedError();
  const routine = body['routine'];
  const { id, title, locale, steps } = routine;
  const version = body['version'];
  if (!isString(id) || !isString(title) || !isString(locale) || !Array.isArray(steps)) {
    throw new MalformedError();
  }
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new MalformedError();
  }
  const defaultDoneBox = layoutDoneBox(routine['layout']);
  const flagged = new Set<string>();
  let titleFlagged = false;
  if (Array.isArray(body['labelFlags'])) {
    for (const f of body['labelFlags'] as unknown[]) {
      if (!isObject(f)) continue;
      if (f['target'] === 'title') titleFlagged = true;
      if (f['target'] === 'step' && isString(f['stepId'])) flagged.add(f['stepId']);
    }
  }
  const symbols: Record<string, SymbolView> = {};
  if (Array.isArray(body['symbols'])) {
    for (const s of body['symbols'] as unknown[]) {
      const ref = isObject(s) ? setSymbol(s['ref']) : undefined;
      if (!isObject(s) || !ref || !isString(s['name'])) throw new MalformedError();
      const imageUrl = isString(s['imageUrl']) ? safeImageUrl(s['imageUrl']) : null;
      symbols[symbolKey(ref)] = { name: s['name'], imageUrl };
    }
  }
  // Only URLs on the API's own photo file route (photos-api.ts); anything else shows no image.
  const photos: Record<string, string> = {};
  if (Array.isArray(body['photos'])) {
    for (const p of body['photos'] as unknown[]) {
      const url = isObject(p) ? safePhotoUrl(p['url']) : null;
      if (isObject(p) && isString(p['photoId']) && url) photos[p['photoId']] = url;
    }
  }
  return {
    id,
    version,
    title,
    titleFlagged,
    locale,
    steps: (steps as unknown[]).map((s) => parseStep(s, flagged, defaultDoneBox)),
    symbols,
    photos,
    layout: parseLayout(routine['layout']),
    routine,
  };
}

const childUrl = (childId: string) => `${CHILDREN_URL}/${encodeURIComponent(childId)}`;

const jsonHeaders = { 'content-type': 'application/json', accept: 'application/json' };

/** API error code to what the page shows. */
const DRAFT_ERRORS: Record<string, DraftError> = {
  'invalid-text': 'invalid-text',
  'login-required': 'login-required',
  'consent-required': 'consent-required',
  'not-found': 'not-found',
  'child-not-found': 'not-found',
  'text-not-enabled': 'text-not-enabled',
  'llm-quota-exceeded': 'quota-exceeded',
  'parse-failed': 'parse-failed',
  'llm-unavailable': 'unavailable',
  'retrieval-unavailable': 'unavailable',
  'routines-unavailable': 'unavailable',
};

/** Sends the typed routine; the API parses it for the child in the account locale. */
export async function createDraft(
  childId: string,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DraftResult> {
  try {
    const res = await fetchImpl(`${childUrl(childId)}/routines/drafts`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ text }),
    });
    const body: unknown = await res.json().catch(() => undefined);
    if (res.ok) {
      const draft = parseDraft(body);
      // The schema needs at least one step: a routine without steps is a failed parse.
      return draft.steps.length === 0 ? { error: 'parse-failed' } : { draft };
    }
    if (res.status === 401) return { error: 'login-required' };
    if (res.status === 404) return { error: 'not-found' };
    const code = isObject(body) && isString(body['error']) ? body['error'] : '';
    const error = Object.hasOwn(DRAFT_ERRORS, code) ? DRAFT_ERRORS[code] : undefined;
    return { error: error ?? 'failed' };
  } catch {
    return { error: 'failed' };
  }
}

/**
 * One hand edit of a stored routine (S-23, issue #70), as the API's edit route takes it. The
 * server applies it to the version the screen shows and stores the result as the next version.
 */
export type StepEdit =
  | { op: 'rename'; stepId: string; label: string }
  | { op: 'move'; stepId: string; toIndex: number }
  | { op: 'remove'; stepId: string }
  | { op: 'add'; index: number; conceptId: string; symbol: SetSymbol; label: string }
  | { op: 'swap'; stepId: string; conceptId: string; symbol: SetSymbol }
  | { op: 'set-photo'; stepId: string; photoId: string }
  | { op: 'set-time'; stepId: string; time: string | null }
  | { op: 'set-done-box'; stepId: string; value: boolean }
  | { op: 'set-location-copy'; stepId: string; value: boolean }
  | { op: 'set-layout'; layout: LayoutChoice }
  | { op: 'set-title'; title: string };

export type EditError =
  | 'conflict'
  | 'login-required'
  | 'not-found'
  | 'symbol-not-for-concept'
  | 'symbol-not-enabled'
  | 'photo-not-found'
  | 'last-step'
  | 'too-many-steps'
  | 'invalid-index'
  | 'step-not-found'
  | 'invalid'
  | 'failed';

export type EditResult = { draft: Draft } | { error: EditError };

/** API error code of a refused edit to what the page shows. */
const EDIT_ERRORS: Record<string, EditError> = {
  'version-conflict': 'conflict',
  'routine-not-found': 'not-found',
  'symbol-not-for-concept': 'symbol-not-for-concept',
  'symbol-not-enabled': 'symbol-not-enabled',
  'photo-not-found': 'photo-not-found',
  'last-step': 'last-step',
  'too-many-steps': 'too-many-steps',
  'invalid-index': 'invalid-index',
  'step-not-found': 'step-not-found',
  'invalid-edit': 'invalid',
};

/** Saves one edit on `baseVersion`; the answer is the routine as stored, a new version. */
export async function saveEdit(
  childId: string,
  routineId: string,
  baseVersion: number,
  edit: StepEdit,
  fetchImpl: typeof fetch = fetch,
): Promise<EditResult> {
  try {
    const url = `${childUrl(childId)}/routines/${encodeURIComponent(routineId)}/versions`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ baseVersion, edit }),
    });
    const body: unknown = await res.json().catch(() => undefined);
    if (res.ok) return { draft: parseDraft(body) };
    if (res.status === 401) return { error: 'login-required' };
    const code = isObject(body) && isString(body['error']) ? body['error'] : '';
    const error = Object.hasOwn(EDIT_ERRORS, code) ? EDIT_ERRORS[code] : undefined;
    return { error: error ?? 'failed' };
  } catch {
    return { error: 'failed' };
  }
}

/**
 * A change by instruction (S-30, LLM-08) before it is stored: the API's patch, sent back as is
 * on apply, and the routine as it would be after it.
 */
export interface Proposal {
  /** The version the patch was made on; apply stores the next one. */
  baseVersion: number;
  /** routine-patch.schema.json 1.0.0 as the API answered it; the page only sends it back. */
  patch: unknown;
  /** The server's record of this proposal; apply names it (S-30). */
  proposalId: string;
  /** The routine after the patch, version `baseVersion` (nothing is stored yet). */
  after: Draft;
}

export type PatchError =
  | 'invalid'
  | 'conflict'
  | 'text-not-enabled'
  | 'quota-exceeded'
  | 'parse-failed'
  | 'refused'
  | 'unavailable'
  | 'login-required'
  | 'consent-required'
  | 'failed';

/** API error code of a change by instruction to what the page shows. */
const PATCH_ERRORS: Record<string, PatchError> = {
  'invalid-instruction': 'invalid',
  'invalid-text': 'invalid',
  // The proposal is unknown, used or too old: the parent asks again.
  'proposal-expired': 'refused',
  'version-conflict': 'conflict',
  'text-not-enabled': 'text-not-enabled',
  'llm-quota-exceeded': 'quota-exceeded',
  'parse-failed': 'parse-failed',
  'llm-unavailable': 'unavailable',
  'retrieval-unavailable': 'unavailable',
  'patches-unavailable': 'unavailable',
  'routines-unavailable': 'unavailable',
  'consent-required': 'consent-required',
  // The patch does not fit the stored routine (any more): the parent asks again.
  'invalid-patch': 'refused',
  'patch-mismatch': 'refused',
  'step-not-found': 'refused',
  'step-id-in-use': 'refused',
  'last-step': 'refused',
  'too-many-steps': 'refused',
};

async function patchError(res: Response): Promise<{ error: PatchError }> {
  if (res.status === 401) return { error: 'login-required' };
  const body: unknown = await res.json().catch(() => undefined);
  const code = isObject(body) && isString(body['error']) ? body['error'] : '';
  return { error: (Object.hasOwn(PATCH_ERRORS, code) && PATCH_ERRORS[code]) || 'failed' };
}

const patchesUrl = (childId: string, routineId: string) =>
  `${childUrl(childId)}/routines/${encodeURIComponent(routineId)}/patches`;

/**
 * Asks the API what the parent's instruction changes in `baseVersion`. Nothing is stored; the
 * instruction is sent once and kept nowhere on this side.
 */
export async function proposePatch(
  childId: string,
  routineId: string,
  baseVersion: number,
  instruction: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ proposal: Proposal } | { error: PatchError }> {
  try {
    const res = await fetchImpl(patchesUrl(childId, routineId), {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ baseVersion, instruction }),
    });
    if (!res.ok) return await patchError(res);
    const body: unknown = await res.json();
    if (
      !isObject(body) ||
      body['baseVersion'] !== baseVersion ||
      !isObject(body['patch']) ||
      !isString(body['proposalId'])
    ) {
      throw new MalformedError();
    }
    const after = parseDraft({ ...body, version: baseVersion });
    return {
      proposal: { baseVersion, patch: body['patch'], proposalId: body['proposalId'], after },
    };
  } catch {
    return { error: 'failed' };
  }
}

/** Stores the proposed patch on its base version; the answer is the routine as stored. */
export async function applyRoutinePatch(
  childId: string,
  routineId: string,
  proposal: Pick<Proposal, 'baseVersion' | 'patch' | 'proposalId'>,
  fetchImpl: typeof fetch = fetch,
): Promise<{ draft: Draft } | { error: PatchError }> {
  const { baseVersion, patch, proposalId } = proposal;
  try {
    const res = await fetchImpl(`${patchesUrl(childId, routineId)}/apply`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ baseVersion, patch, proposalId }),
    });
    if (!res.ok) return await patchError(res);
    return { draft: parseDraft(await res.json()) };
  } catch {
    return { error: 'failed' };
  }
}

/** The latest stored version of a routine, after an edit lost to another window. */
export async function fetchRoutine(
  childId: string,
  routineId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Draft | 'failed'> {
  try {
    const res = await fetchImpl(`${childUrl(childId)}/routines/${encodeURIComponent(routineId)}`, {
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return 'failed';
    return parseDraft(await res.json());
  } catch {
    return 'failed';
  }
}

/**
 * A saved routine opened in the editor (S-29): its latest version, or why it cannot be shown,
 * so a lost login or a missing consent is not told as "not found".
 */
export async function openRoutine(
  childId: string,
  routineId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DraftResult> {
  try {
    const res = await fetchImpl(`${childUrl(childId)}/routines/${encodeURIComponent(routineId)}`, {
      headers: { accept: 'application/json' },
    });
    if (res.status === 401) return { error: 'login-required' };
    if (res.status === 404) return { error: 'not-found' };
    const body: unknown = await res.json().catch(() => undefined);
    if (!res.ok) {
      const consent =
        res.status === 403 &&
        typeof body === 'object' &&
        body !== null &&
        (body as Record<string, unknown>)['error'] === 'consent-required';
      return { error: consent ? 'consent-required' : 'failed' };
    }
    return { draft: parseDraft(body) };
  } catch {
    return { error: 'failed' };
  }
}

/**
 * Render refusals of the preview the page names a fix for (API `PREVIEW_REFUSALS`); any other
 * reason shows the general failure.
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
  // A step's photo was deleted (S-26).
  'photo-missing',
] as const;
export type PreviewRefusal = (typeof PREVIEW_REFUSALS)[number];

export interface Preview {
  version: number;
  /** Pages of the whole PDF; `pages` may hold only the first ones. */
  pageCount: number;
  /** PNG data URLs, one per previewed page. */
  pages: string[];
  warnings: { code: string; stepId: string }[];
}

export type PreviewResult =
  | { preview: Preview }
  | { error: 'refused'; reason: PreviewRefusal }
  /** A newer version was stored; the page asks again for that one. */
  | { error: 'stale' }
  | { error: 'login-required' | 'unavailable' | 'failed' };

/** Plain base64 only, so a page can only ever be a PNG data URL. */
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function parsePreview(body: unknown, version: number): Preview {
  if (!isObject(body) || body['version'] !== version || !Array.isArray(body['pages'])) {
    throw new MalformedError();
  }
  const pages = body['pages'] as unknown[];
  const pageCount = body['pageCount'];
  if (pages.length === 0 || typeof pageCount !== 'number' || pageCount < pages.length) {
    throw new MalformedError();
  }
  const warnings = Array.isArray(body['warnings'])
    ? (body['warnings'] as unknown[]).flatMap((w) =>
        isObject(w) && isString(w['code']) && isString(w['stepId'])
          ? [{ code: w['code'], stepId: w['stepId'] }]
          : [],
      )
    : [];
  return {
    version,
    pageCount,
    pages: pages.map((p) => {
      if (!isString(p) || !BASE64.test(p)) throw new MalformedError();
      return `data:image/png;base64,${p}`;
    }),
    warnings,
  };
}

/** The rasterised pages of the real PDF of one stored version (S-24, PDF-07). */
export async function fetchPreview(
  childId: string,
  routineId: string,
  version: number,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<PreviewResult> {
  try {
    const url = `${childUrl(childId)}/routines/${encodeURIComponent(routineId)}/preview?version=${version}`;
    const res = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      ...(signal && { signal }),
    });
    const body: unknown = await res.json().catch(() => undefined);
    if (res.ok) return { preview: parsePreview(body, version) };
    if (res.status === 401) return { error: 'login-required' };
    if (res.status === 409) return { error: 'stale' };
    if (res.status === 503) return { error: 'unavailable' };
    const reason = isObject(body) ? body['reason'] : undefined;
    if (res.status === 422 && (PREVIEW_REFUSALS as readonly unknown[]).includes(reason)) {
      return { error: 'refused', reason: reason as PreviewRefusal };
    }
    return { error: 'failed' };
  } catch {
    return { error: 'failed' };
  }
}

/** One symbol the picker offers: its concept, the symbol and its name in the locale. */
export interface PickerItem {
  conceptId: string;
  category: string;
  symbol: SetSymbol;
  name: string;
  imageUrl: string | null;
}

export interface PickerData {
  /** Category IDs with the number of symbols in each, for browsing without typing. */
  categories: { id: string; count: number }[];
  /** Symbols of the chosen category or search; empty when neither is given. */
  results: PickerItem[];
}

const PICKER_URL = '/v1/symbols/picker';

function parsePicker(body: unknown): PickerData {
  if (!isObject(body) || !Array.isArray(body['categories']) || !Array.isArray(body['results'])) {
    throw new MalformedError();
  }
  const categories = (body['categories'] as unknown[]).map((c) => {
    if (!isObject(c) || !isString(c['id']) || typeof c['count'] !== 'number') {
      throw new MalformedError();
    }
    return { id: c['id'], count: c['count'] };
  });
  const results = (body['results'] as unknown[]).map((r): PickerItem => {
    const symbol = isObject(r) ? setSymbol(r['ref']) : undefined;
    if (!isObject(r) || !symbol || !isString(r['conceptId']) || !isString(r['name'])) {
      throw new MalformedError();
    }
    return {
      conceptId: r['conceptId'],
      category: isString(r['category']) ? r['category'] : '',
      symbol,
      name: r['name'],
      imageUrl: isString(r['imageUrl']) ? safeImageUrl(r['imageUrl']) : null,
    };
  });
  return { categories, results };
}

/** The picker's categories, and the symbols of a category and/or search words. */
export async function fetchPicker(
  locale: string,
  query: { category?: string; q?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<PickerData | 'failed'> {
  const params = new URLSearchParams({ locale });
  if (query.category) params.set('category', query.category);
  if (query.q) params.set('q', query.q);
  try {
    const res = await fetchImpl(`${PICKER_URL}?${params.toString()}`, {
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return 'failed';
    return parsePicker(await res.json());
  } catch {
    return 'failed';
  }
}

/** Remembers the parent's pick of a candidate for this child (S-10 child memory). */
export async function rememberPick(
  childId: string,
  conceptId: string,
  symbol: SetSymbol,
  fetchImpl: typeof fetch = fetch,
): Promise<'saved' | 'login-required' | 'failed'> {
  try {
    const res = await fetchImpl(`${childUrl(childId)}/symbols/${encodeURIComponent(conceptId)}`, {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify({
        symbol: { setId: symbol.setId, setVersion: symbol.setVersion, symbolId: symbol.symbolId },
      }),
    });
    if (res.ok) return 'saved';
    return res.status === 401 ? 'login-required' : 'failed';
  } catch {
    return 'failed';
  }
}
