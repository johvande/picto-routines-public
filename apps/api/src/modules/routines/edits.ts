// Edit operations on a stored routine document (S-23, DM-03). The parent's hand edits arrive
// as operations, not as whole documents, so the server only ever stores documents it built
// itself from the parsed draft (version 1) and these operations. Each operation gives a new
// document; the routes store it as the next version. Pure functions: no I/O, no logging.
// Rules follow routine.schema.json: 1 to 40 steps, step IDs s1 to s999, labels 1 to 80
// characters, times HH:MM (24 h). A title uses the snapshot-name rules (issue #70, S29-3).
// The compiled API cannot import packages/schema (S05-11), so these few rules are repeated
// here and the edited document is never validated in full.

export interface SetSymbol {
  setId: string;
  setVersion: string;
  symbolId: string;
}

/** The parts of a step an edit touches; anything else on the step is kept as it is. */
export interface StoredStep {
  id: string;
  conceptId: string;
  /** True when `conceptId` is the model's concept hint (schema 1.1.0); absent means false. */
  conceptFromHint?: boolean;
  label: string;
  symbol: { kind: string } & Record<string, unknown>;
  match?: Record<string, unknown>;
  time?: string;
  doneBox?: boolean;
  locationCopy?: boolean;
  [key: string]: unknown;
}

/** A routine document (routine.schema.json) as stored; fields other than steps pass through. */
export interface StoredRoutine {
  id: string;
  childId: string;
  locale: string;
  /** Parent text, same rules as a snapshot name (issue #70). */
  title?: string;
  steps: StoredStep[];
  updatedAt?: string;
  [key: string]: unknown;
}

export type RoutineEdit =
  | { op: 'rename'; stepId: string; label: string }
  | { op: 'move'; stepId: string; toIndex: number }
  | { op: 'remove'; stepId: string }
  | { op: 'add'; index: number; conceptId: string; symbol: SetSymbol; label: string }
  /** `conceptId` is the picture's concept; the step keeps its own (ADR-0084). */
  | { op: 'swap'; stepId: string; conceptId: string; symbol: SetSymbol }
  | { op: 'set-photo'; stepId: string; photoId: string }
  | { op: 'set-time'; stepId: string; time: string | null }
  | { op: 'set-done-box'; stepId: string; value: boolean }
  | { op: 'set-location-copy'; stepId: string; value: boolean }
  | { op: 'set-layout'; layout: StoredLayout }
  /** Issue #70: rename the routine (including a duplicate that kept the old title). */
  | { op: 'set-title'; title: string };

/** routine.schema.json `layout.template` (PDF-02). */
export const TEMPLATE_IDS = [
  'vertical-strip',
  'horizontal-row',
  'cut-out-cards',
  'now-next',
] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];

/** routine.schema.json `$defs.paper`. */
export type StoredPaper =
  | { size: 'A4' | 'Letter' | 'A5'; orientation: 'portrait' | 'landscape' }
  | { size: 'custom'; widthMm: number; heightMm: number; orientation?: 'portrait' | 'landscape' };

/** routine.schema.json `layout.options`. */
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
 * The parts of `layout` the parent picks (S-24). `direction` stays as stored (only ltr ships,
 * I18N-04) and `templateVersion` is the server's.
 */
export interface StoredLayout {
  template: TemplateId;
  paper: StoredPaper;
  options: LayoutOptions;
}

export type EditRefusal =
  | 'step-not-found'
  | 'invalid-index'
  | 'last-step'
  | 'too-many-steps'
  /** S-30: a patch adds a step with an ID the routine or the patch already used. */
  | 'step-id-in-use'
  /** S-30: the patch was made for another routine. */
  | 'patch-mismatch';

export class EditRefusedError extends Error {
  override name = 'EditRefusedError';
  constructor(readonly code: EditRefusal) {
    super(code);
  }
}

/** routine.schema.json `steps.maxItems`. */
export const MAX_STEPS = 40;
/** routine.schema.json `$defs.label.maxLength` (code points). */
export const MAX_LABEL_LENGTH = 80;

// Identifiers, not user text: the ASCII classes are those of routine.schema.json.
const STEP_ID = /^s[0-9]{1,3}$/;
export const CONCEPT_ID = /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)+$/;
const SET_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// symbol-set-spec.md section 1: set versions and symbol IDs become object keys and URLs.
const ASSET_ID = /^[A-Za-z0-9](?:[A-Za-z0-9_-]|\.(?!\.))*$/;
export const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
// routine.schema.json `$defs.uuid`: a photo ID (S-26).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Control, format (bidi overrides, zero-width), line and paragraph separator characters: they
// can hide or reorder text on a card. Same rule as the child nickname.
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Exactly these keys: none missing, none extra. */
export const hasOnly = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).every((key) => keys.includes(key)) && keys.every((key) => key in v);

const isIndex = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_STEPS;

export const isStepId = (v: unknown): v is string => typeof v === 'string' && STEP_ID.test(v);

/** NFC, trimmed, 1 to 80 code points, no control or format characters; else undefined. */
export function normaliseLabel(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const label = raw.normalize('NFC').trim();
  const length = [...label].length;
  if (length === 0 || length > MAX_LABEL_LENGTH || CONTROL.test(label)) return undefined;
  return label;
}

/**
 * A routine title (issue #70): same rules as a snapshot name (S29-3). NFC, trimmed, 1 to 80
 * code points, no control characters (`\p{Cc}`). Bidi overrides and other format characters
 * are allowed; the UI isolates them in `<bdi>`.
 */
export function normaliseTitle(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const title = raw.normalize('NFC').trim();
  const length = [...title].length;
  if (length === 0 || length > MAX_LABEL_LENGTH || /\p{Cc}/u.test(title)) return undefined;
  return title;
}

/** A set symbol reference `{ setId, setVersion, symbolId }` and nothing else. */
export function parseSetSymbol(raw: unknown): SetSymbol | undefined {
  if (!isObject(raw) || !hasOnly(raw, ['setId', 'setVersion', 'symbolId'])) return undefined;
  const { setId, setVersion, symbolId } = raw;
  if (
    typeof setId !== 'string' ||
    setId.length > 100 ||
    !SET_ID.test(setId) ||
    typeof setVersion !== 'string' ||
    setVersion.length > 40 ||
    !ASSET_ID.test(setVersion) ||
    typeof symbolId !== 'string' ||
    symbolId.length > 200 ||
    !ASSET_ID.test(symbolId)
  ) {
    return undefined;
  }
  return { setId, setVersion, symbolId };
}

export const isConceptId = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 200 && CONCEPT_ID.test(v);

const ORIENTATIONS: readonly unknown[] = ['portrait', 'landscape'];
const PRESETS: readonly unknown[] = ['A4', 'Letter', 'A5'];
/** routine.schema.json custom paper limits per side (PDF-05). */
const PAPER_MM = { min: 50, max: 1000 } as const;

const isSide = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= PAPER_MM.min && v <= PAPER_MM.max;

function parsePaper(raw: unknown): StoredPaper | undefined {
  if (!isObject(raw)) return undefined;
  const { size, orientation, widthMm, heightMm } = raw;
  if (PRESETS.includes(size)) {
    if (!hasOnly(raw, ['size', 'orientation']) || !ORIENTATIONS.includes(orientation)) {
      return undefined;
    }
    return raw as StoredPaper;
  }
  if (size !== 'custom' || !isSide(widthMm) || !isSide(heightMm)) return undefined;
  if (orientation === undefined) {
    return hasOnly(raw, ['size', 'widthMm', 'heightMm']) ? { size, widthMm, heightMm } : undefined;
  }
  if (!hasOnly(raw, ['size', 'widthMm', 'heightMm', 'orientation'])) return undefined;
  if (!ORIENTATIONS.includes(orientation)) return undefined;
  return raw as StoredPaper;
}

const FLAG_OPTIONS = [
  'doneBox',
  'doneArea',
  'howToPage',
  'cutLines',
  'showTimes',
  'showLabels',
  'printNotes',
] as const;

function parseOptions(raw: unknown): LayoutOptions | undefined {
  if (!isObject(raw)) return undefined;
  const options: LayoutOptions = {};
  for (const [key, value] of Object.entries(raw)) {
    if ((FLAG_OPTIONS as readonly string[]).includes(key)) {
      if (typeof value !== 'boolean') return undefined;
      options[key as (typeof FLAG_OPTIONS)[number]] = value;
    } else if (key === 'colourMode') {
      if (value !== 'colour' && value !== 'bw') return undefined;
      options.colourMode = value;
    } else if (key === 'cardsPerPage') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 24) {
        return undefined;
      }
      options.cardsPerPage = value;
    } else {
      return undefined;
    }
  }
  return options;
}

/** A layout choice `{ template, paper, options }` and nothing else, or undefined. */
export function parseLayout(raw: unknown): StoredLayout | undefined {
  if (!isObject(raw) || !hasOnly(raw, ['template', 'paper', 'options'])) return undefined;
  const template = raw['template'];
  if (!(TEMPLATE_IDS as readonly unknown[]).includes(template)) return undefined;
  const paper = parsePaper(raw['paper']);
  const options = parseOptions(raw['options']);
  if (!paper || !options) return undefined;
  return { template: template as TemplateId, paper, options };
}

/** One edit from the HTTP body, or undefined when it is not exactly a known operation. */
export function parseEdit(body: unknown): RoutineEdit | undefined {
  if (!isObject(body)) return undefined;
  const b = body;
  switch (b['op']) {
    case 'rename': {
      const label = normaliseLabel(b['label']);
      if (!hasOnly(b, ['op', 'stepId', 'label']) || !isStepId(b['stepId']) || !label) break;
      return { op: 'rename', stepId: b['stepId'], label };
    }
    case 'move':
      if (!hasOnly(b, ['op', 'stepId', 'toIndex']) || !isStepId(b['stepId'])) break;
      if (!isIndex(b['toIndex'])) break;
      return { op: 'move', stepId: b['stepId'], toIndex: b['toIndex'] };
    case 'remove':
      if (!hasOnly(b, ['op', 'stepId']) || !isStepId(b['stepId'])) break;
      return { op: 'remove', stepId: b['stepId'] };
    case 'add': {
      const label = normaliseLabel(b['label']);
      const symbol = parseSetSymbol(b['symbol']);
      if (!hasOnly(b, ['op', 'index', 'conceptId', 'symbol', 'label'])) break;
      if (!isIndex(b['index']) || !isConceptId(b['conceptId']) || !symbol || !label) break;
      return { op: 'add', index: b['index'], conceptId: b['conceptId'], symbol, label };
    }
    case 'swap': {
      const symbol = parseSetSymbol(b['symbol']);
      if (!hasOnly(b, ['op', 'stepId', 'conceptId', 'symbol']) || !isStepId(b['stepId'])) break;
      if (!isConceptId(b['conceptId']) || !symbol) break;
      return { op: 'swap', stepId: b['stepId'], conceptId: b['conceptId'], symbol };
    }
    case 'set-photo': {
      const photoId = b['photoId'];
      if (!hasOnly(b, ['op', 'stepId', 'photoId']) || !isStepId(b['stepId'])) break;
      if (typeof photoId !== 'string' || !UUID.test(photoId)) break;
      return { op: 'set-photo', stepId: b['stepId'], photoId };
    }
    case 'set-time': {
      const time = b['time'];
      if (!hasOnly(b, ['op', 'stepId', 'time']) || !isStepId(b['stepId'])) break;
      if (time !== null && (typeof time !== 'string' || !TIME.test(time))) break;
      return { op: 'set-time', stepId: b['stepId'], time };
    }
    case 'set-done-box':
    case 'set-location-copy': {
      const value = b['value'];
      if (!hasOnly(b, ['op', 'stepId', 'value']) || !isStepId(b['stepId'])) break;
      if (typeof value !== 'boolean') break;
      return { op: b['op'], stepId: b['stepId'], value };
    }
    case 'set-layout': {
      const layout = parseLayout(b['layout']);
      if (!hasOnly(b, ['op', 'layout']) || !layout) break;
      return { op: 'set-layout', layout };
    }
    case 'set-title': {
      const title = normaliseTitle(b['title']);
      if (!hasOnly(b, ['op', 'title']) || !title) break;
      return { op: 'set-title', title };
    }
  }
  return undefined;
}

/** A parent's choice (routine.schema.json `parent-pick`): no candidates are left. */
const PARENT_PICK = { method: 'parent-pick', confidence: 1 } as const;
/** A parent's own photo (routine.schema.json `parent-photo`, S-26). */
const PARENT_PHOTO = { method: 'parent-photo', confidence: 1 } as const;

/** The lowest step number above every one in use, or the lowest free one below it. */
function nextStepId(steps: readonly StoredStep[]): string {
  const used = new Set(steps.map((s) => Number(s.id.slice(1))));
  const above = Math.max(0, ...used) + 1;
  if (above <= 999) return `s${above}`;
  let n = 1;
  while (used.has(n)) n += 1;
  return `s${n}`;
}

/**
 * The document after one edit, as a new object (the given one is not changed), with
 * `updatedAt` set to `now`. Steps the edit does not touch keep every field as they were.
 * Throws EditRefusedError for an unknown step, the last step's removal, a 41st step, or an
 * add or move past the end (`invalid-index`).
 */
export function applyEdit(doc: StoredRoutine, edit: RoutineEdit, now: Date): StoredRoutine {
  const steps = [...doc.steps];
  const done = (next: StoredStep[]): StoredRoutine => ({
    ...doc,
    steps: next,
    updatedAt: now.toISOString(),
  });

  if (edit.op === 'add') {
    if (steps.length >= MAX_STEPS) throw new EditRefusedError('too-many-steps');
    if (edit.index > steps.length) throw new EditRefusedError('invalid-index');
    steps.splice(edit.index, 0, {
      id: nextStepId(steps),
      conceptId: edit.conceptId,
      label: edit.label,
      symbol: { kind: 'set', ...edit.symbol },
      match: { ...PARENT_PICK },
    });
    return done(steps);
  }

  if (edit.op === 'set-layout') {
    // The stored layout keeps `direction`; a pinned template version belongs to its template,
    // so another template renders with its current version.
    const before = isObject(doc['layout']) ? doc['layout'] : {};
    const { templateVersion, ...kept } = before;
    return {
      ...done(steps),
      layout: {
        ...kept,
        ...(templateVersion !== undefined &&
          before['template'] === edit.layout.template && { templateVersion }),
        template: edit.layout.template,
        paper: edit.layout.paper,
        options: edit.layout.options,
      },
    };
  }

  if (edit.op === 'set-title') {
    return { ...done(steps), title: edit.title };
  }

  const at = steps.findIndex((s) => s.id === edit.stepId);
  const current = steps[at];
  if (!current) throw new EditRefusedError('step-not-found');
  const replace = (next: StoredStep) => done(steps.map((s, i) => (i === at ? next : s)));

  switch (edit.op) {
    case 'rename':
      return replace({ ...current, label: edit.label });
    case 'move': {
      if (edit.toIndex >= steps.length) throw new EditRefusedError('invalid-index');
      steps.splice(at, 1);
      steps.splice(edit.toIndex, 0, current);
      return done(steps);
    }
    case 'remove':
      if (steps.length === 1) throw new EditRefusedError('last-step');
      return done(steps.filter((_, i) => i !== at));
    case 'swap':
      // The step keeps its concept and label, also for a picture of another concept
      // (ADR-0084); `edit.conceptId` names the picture's concept and is not stored.
      return replace({
        ...current,
        symbol: { kind: 'set', ...edit.symbol },
        match: { ...PARENT_PICK },
      });
    case 'set-photo':
      // The parent's own photo (PIC-09): label and concept stay, so the card keeps its name.
      return replace({
        ...current,
        symbol: { kind: 'photo', photoId: edit.photoId },
        match: { ...PARENT_PHOTO },
      });
    case 'set-time': {
      const next = { ...current };
      // No time: the field goes (routine.schema.json has no null time).
      if (edit.time === null) delete next.time;
      else next.time = edit.time;
      return replace(next);
    }
    case 'set-done-box':
      return replace({ ...current, doneBox: edit.value });
    case 'set-location-copy':
      return replace({ ...current, locationCopy: edit.value });
  }
}
