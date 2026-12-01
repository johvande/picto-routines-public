// State of the routine editor (S-22, S-23) and the pure steps between states, so the page
// logic is tested without a DOM. Hand edits (S-23) go to the server one at a time: the screen
// shows what the server stored (each edit is a new version, DM-03), never a guess. A pick of
// one of the 3 candidates is a `swap` edit like any other symbol change.
import type { Child } from '../children/children-api';
import type {
  Draft,
  DraftError,
  DraftResult,
  EditError,
  EditResult,
  LayoutChoice,
  StepEdit,
} from './routines-api';

/**
 * The control that gets focus after an edit or a closed picker: a step, one of its buttons,
 * or "Add a step" (stepId '').
 */
export type FocusControl =
  'step' | 'move-up' | 'move-down' | 'change-picture' | 'use-photo' | 'add';

export interface FocusTarget {
  stepId: string;
  control: FocusControl;
}

/**
 * What a picker chooses for: one step's picture or a new step at the end (the symbol picker),
 * or the parent's own photo for one step (the photo picker, S-26).
 */
export type PickerTarget =
  { kind: 'swap'; stepId: string } | { kind: 'add' } | { kind: 'photo'; stepId: string };

export type EditorState =
  | { status: 'loading' }
  | { status: 'login-required' }
  | { status: 'no-children' }
  | { status: 'error' }
  | {
      status: 'ready';
      children: Child[];
      /** The child the routine is for. */
      childId: string;
      /** A draft request is running. */
      busy: boolean;
      error?: DraftError;
      draft?: Draft;
      /** The draft just arrived: focus moves to the steps heading. */
      justParsed?: boolean;
      /** An edit is being saved; edit controls do nothing until it settles. */
      saving?: boolean;
      /** The last edit was stored: the status line names the version. */
      justSaved?: boolean;
      /** The last edit was not stored. */
      saveError?: EditError;
      /** The kind of the last settled edit, so its outcome shows where it was made (S-24). */
      lastEditOp?: StepEdit['op'];
      /** The layout being saved, so the picker shows it and the next choice builds on it. */
      savingLayout?: LayoutChoice;
      /** The card open when the save started: the save moves focus only while it is still open. */
      savingOpenStepId?: string;
      /** The last layout choice made while a save ran; the page saves it next (S-24). */
      queuedLayout?: LayoutChoice;
      /**
       * The save running was started by leaving a name or time field. A click on the card in the
       * same move (Verwijderen, Geen tijd, a box) is kept, not refused: the field save starts on
       * blur, just before the click lands.
       */
      savingField?: Extract<StepEdit, { op: 'rename' | 'set-time' }>;
      /** The edit clicked while a field save ran; the page saves it next, a failure drops it. */
      queuedEdit?: StepEdit;
      /** Where focus goes once after the last edit (or after closing a field). */
      focus?: FocusTarget;
      /** The symbol picker is open. */
      picker?: PickerTarget;
      /** The step card that is open in place (story 3); at most one. */
      openStepId?: string;
    };

type Ready = Extract<EditorState, { status: 'ready' }>;

/** The state after the children were loaded; `preferred` is the child from the address. */
export function editorStateAfterChildren(
  children: Child[] | 'login-required',
  preferred: string | undefined,
): EditorState {
  if (children === 'login-required') return { status: 'login-required' };
  const [first] = children;
  if (!first) return { status: 'no-children' };
  const chosen = children.find((c) => c.id === preferred) ?? first;
  return { status: 'ready', children, childId: chosen.id, busy: false };
}

/**
 * A child was added on the type screen (story 2, Task 4): it joins the list and is selected,
 * like another child picked in the picker (the cards of the previous child go). While a draft
 * runs the child is only listed: the running draft keeps its child.
 */
export function childAdded(state: EditorState, child: Child): EditorState {
  if (state.status === 'no-children') {
    return { status: 'ready', children: [child], childId: child.id, busy: false };
  }
  if (state.status !== 'ready') return state;
  const children = [...state.children, child];
  if (state.busy) return { ...state, children };
  return { status: 'ready', children, childId: child.id, busy: false };
}

/**
 * The consent for one child was stored (PRV-02). That child may no longer be the selected
 * one; a consent-required draft error goes only when it was about that child.
 */
export function consentGiven(state: EditorState, childId: string): EditorState {
  if (state.status !== 'ready') return state;
  const children = state.children.map((c) =>
    c.id === childId ? { ...c, consent: { ...c.consent, given: true } } : c,
  );
  const clears = state.childId === childId && state.error === 'consent-required';
  return { ...state, children, ...(clears ? { error: undefined } : {}) };
}

/**
 * A draft request starts. The one-shot markers go, so the next parse moves focus again (the
 * heading's ref is detached here and attached again then), and an old error leaves the screen.
 * A running save stays marked; its answer only lands on the draft it was made on.
 */
export function startDraft(state: EditorState, childId: string): EditorState {
  if (state.status !== 'ready') return state;
  return {
    status: 'ready',
    children: state.children,
    childId,
    busy: true,
    ...(state.draft && { draft: state.draft }),
    ...(state.saving && { saving: true }),
  };
}

/** The draft request answered. A failure keeps the steps already on screen. */
export function draftArrived(state: EditorState, result: DraftResult): EditorState {
  if (state.status !== 'ready') return state;
  const base = { status: 'ready' as const, children: state.children, childId: state.childId };
  if ('draft' in result) return { ...base, busy: false, draft: result.draft, justParsed: true };
  if (result.error === 'login-required') return { status: 'login-required' };
  return {
    ...base,
    busy: false,
    error: result.error,
    ...(state.draft && { draft: state.draft }),
    ...(state.saving && { saving: true }),
  };
}

/** The type screen's address for a new routine for a child (`/`, design 6.4). */
export const newRoutineAddress = (childId: string): string =>
  `/?child=${encodeURIComponent(childId)}`;

/**
 * The address of the stored routine on screen (the saved-routine route, S-29), so a reload
 * opens it again at its latest version. Undefined while nothing is stored: the address stays.
 */
export function editorAddress(state: EditorState): string | undefined {
  if (state.status !== 'ready' || !state.draft) return undefined;
  return `/routines/${encodeURIComponent(state.draft.id)}?child=${encodeURIComponent(state.childId)}`;
}

/** One edit on the screen's draft and version, for one child. */
export interface SaveRequest {
  draftId: string;
  childId: string;
  baseVersion: number;
  edit: StepEdit;
}

/** The answer belongs to the draft on screen (same routine, same child). */
const isFor = (
  state: EditorState,
  request: Pick<SaveRequest, 'draftId' | 'childId'>,
): state is Ready =>
  state.status === 'ready' &&
  state.draft?.id === request.draftId &&
  state.childId === request.childId;

/** Only the lasting parts: the outcome of the last edit, focus and picker go. */
const settled = (state: Ready): Ready => ({
  status: 'ready',
  children: state.children,
  childId: state.childId,
  busy: state.busy,
  ...(state.error && { error: state.error }),
  ...(state.draft && { draft: state.draft }),
  ...(state.openStepId && { openStepId: state.openStepId }),
});

/**
 * A picker opened during a field save stays open when that save is stored. A failed save closes
 * it: after a conflict the routine on screen is replaced, and its step may be gone.
 */
const pickerOn = (state: Ready, draft: Draft): { picker?: PickerTarget } => {
  const { picker } = state;
  if (!state.savingField || !picker) return {};
  return picker.kind === 'add' || draft.steps.some((s) => s.id === picker.stepId) ? { picker } : {};
};

/** The open card of a state, kept only while its step is in the draft now on screen. */
const openOn = (state: Ready, draft: Draft): { openStepId: string | undefined } => ({
  openStepId: draft.steps.some((s) => s.id === state.openStepId) ? state.openStepId : undefined,
});

/** An edit starts saving, unless one is running already or it is not for this draft. */
export function startSave(state: EditorState, request: SaveRequest): EditorState {
  if (!isFor(state, request) || state.saving) return state;
  const { edit } = request;
  return {
    ...settled(state),
    saving: true,
    ...(state.openStepId && { savingOpenStepId: state.openStepId }),
    ...(edit.op === 'set-layout' && { savingLayout: edit.layout }),
    ...((edit.op === 'rename' || edit.op === 'set-time') && { savingField: edit }),
    // A layout chosen during the field save before this one waits for this one (queueEdit).
    ...(edit.op !== 'set-layout' && state.queuedLayout && { queuedLayout: state.queuedLayout }),
  };
}

/**
 * An edit made while a field save runs (see `savingField`): only the first is kept, so a
 * double click does not do the same thing twice. Any other running save refuses it.
 */
export function queueEdit(state: EditorState, edit: StepEdit): EditorState {
  if (state.status !== 'ready' || !state.savingField || state.queuedEdit) return state;
  return { ...state, queuedEdit: edit };
}

/**
 * A layout choice made while a save runs. Arrow keys make a choice per press, so it is not
 * refused but kept: only the last one, saved once the running save is stored.
 */
export function queueLayout(state: EditorState, layout: LayoutChoice): EditorState {
  if (state.status !== 'ready' || !state.saving) return state;
  return { ...state, queuedLayout: layout };
}

/** The layout the picker shows: the queued choice, the one saving, else the stored one. */
export function shownLayout(state: EditorState): LayoutChoice | null | undefined {
  if (state.status !== 'ready') return undefined;
  return state.queuedLayout ?? state.savingLayout ?? state.draft?.layout;
}

/**
 * The stored version the print preview is asked for (S-24). None while a save runs: that
 * version is about to be replaced, and asking for it would race the save (a 409 shown as
 * "changed elsewhere") and render pages nobody sees.
 */
export function previewTarget(
  state: EditorState,
): { childId: string; routineId: string; version: number } | undefined {
  if (state.status !== 'ready' || state.saving || !state.draft?.layout) return undefined;
  return { childId: state.childId, routineId: state.draft.id, version: state.draft.version };
}

/**
 * Where focus goes after a stored edit: the moved step's button that moved it (so the next
 * press moves it again), the step that took a removed step's place (or the one before it), a
 * new step, or the edited step. Toggles and layout choices keep focus on their control.
 */
export function focusAfter(edit: StepEdit, before: Draft, after: Draft): FocusTarget | undefined {
  switch (edit.op) {
    case 'move': {
      const from = before.steps.findIndex((s) => s.id === edit.stepId);
      return { stepId: edit.stepId, control: edit.toIndex < from ? 'move-up' : 'move-down' };
    }
    case 'remove': {
      const at = before.steps.findIndex((s) => s.id === edit.stepId);
      const next = after.steps[Math.min(at, after.steps.length - 1)];
      return next && { stepId: next.id, control: 'step' };
    }
    case 'add': {
      const known = new Set(before.steps.map((s) => s.id));
      const added = after.steps.find((s) => !known.has(s.id));
      return added && { stepId: added.id, control: 'step' };
    }
    case 'rename':
      // The name saves when the parent leaves the field: focus stays where they went (Enter
      // already put it on the card's button).
      return undefined;
    case 'set-time':
      // Same for a time; "Geen tijd" sits in the time form, which is new after the answer, so
      // focus goes to the card's button.
      return edit.time === null ? { stepId: edit.stepId, control: 'step' } : undefined;
    case 'set-done-box':
    case 'set-location-copy':
    case 'set-layout':
    case 'set-title':
      // A title change comes from the top bar, which keeps focus on its pencil (issue #70).
      return undefined;
    default:
      return { stepId: edit.stepId, control: 'step' };
  }
}

/** The save answered. Only the draft it was made on changes; a failure keeps the screen. */
export function saveArrived(
  state: EditorState,
  request: SaveRequest,
  result: EditResult,
): EditorState {
  if (!isFor(state, request) || !state.draft) return state;
  if ('draft' in result) {
    // Another card opened (and took focus) while the save ran: focus stays with the parent.
    const focus =
      state.openStepId === state.savingOpenStepId
        ? focusAfter(request.edit, state.draft, result.draft)
        : undefined;
    return {
      ...settled(state),
      ...openOn(state, result.draft),
      draft: result.draft,
      justSaved: true,
      lastEditOp: request.edit.op,
      ...(focus && { focus }),
      // A choice made meanwhile is saved next, on this version; a failure drops it.
      ...(state.queuedLayout && { queuedLayout: state.queuedLayout }),
      ...(state.queuedEdit && { queuedEdit: state.queuedEdit }),
      ...pickerOn(state, result.draft),
    };
  }
  if (result.error === 'login-required') return { status: 'login-required' };
  // A picker opened during the field save closes, with focus back where closing it would put it.
  const closed = state.savingField && state.picker ? closePicker(state) : undefined;
  return {
    ...settled(state),
    saveError: result.error,
    lastEditOp: request.edit.op,
    ...(closed?.status === 'ready' && closed.focus && { focus: closed.focus }),
  };
}

/**
 * After a conflict (the routine changed in another window) the page reads the latest stored
 * version; the screen shows it and keeps the message, so the parent makes the change again.
 */
export function conflictLoaded(
  state: EditorState,
  request: PatchTarget,
  latest: Draft | 'failed',
): EditorState {
  if (latest === 'failed' || !isFor(state, request) || state.saving) return state;
  return { ...state, ...openOn(state, latest), draft: latest };
}

/** The routine a change by instruction is applied to (S-30). */
export type PatchTarget = Pick<SaveRequest, 'draftId' | 'childId'>;

/**
 * A change by instruction is being stored (S-30): hand edits wait like during a save, so the
 * version the patch was made on is still the one on screen when it lands.
 */
export function startPatch(state: EditorState, target: PatchTarget): EditorState {
  if (!isFor(state, target) || state.saving) return state;
  return { ...settled(state), saving: true };
}

/**
 * The apply answered. The stored version replaces the screen and is marked saved; a failure
 * keeps the steps (the instruction panel names it).
 */
export function patchArrived(
  state: EditorState,
  target: PatchTarget,
  result: { draft: Draft } | { error: string },
): EditorState {
  if (!isFor(state, target)) return state;
  if ('draft' in result) {
    return {
      ...settled(state),
      ...openOn(state, result.draft),
      draft: result.draft,
      justSaved: true,
      // A layout chosen during the apply is saved next, on this version (like saveArrived).
      ...(state.queuedLayout && { queuedLayout: state.queuedLayout }),
    };
  }
  if (result.error === 'login-required') return { status: 'login-required' };
  return settled(state);
}

/**
 * Opens the picker. During a field save too (`savingField`): opening it right after leaving a
 * name is a natural next move, and a choice made in it is queued like any click (queueEdit).
 */
export function openPicker(state: EditorState, target: PickerTarget): EditorState {
  if (state.status !== 'ready' || !state.draft) return state;
  if (state.saving) return state.savingField ? { ...state, picker: target } : state;
  return { ...settled(state), picker: target };
}

/**
 * The picker closed. Without a choice (Escape, the close button) focus goes back to the button
 * that opened it; not every browser does that for a dialog. After a choice the picker is
 * already gone (startSave) and the save decides where focus goes.
 */
export function closePicker(state: EditorState): EditorState {
  if (state.status !== 'ready' || !state.picker) return state;
  const { picker, ...rest } = state;
  const focus: FocusTarget =
    picker.kind === 'swap'
      ? { stepId: picker.stepId, control: 'change-picture' }
      : picker.kind === 'photo'
        ? { stepId: picker.stepId, control: 'use-photo' }
        : { stepId: '', control: 'add' };
  return { ...rest, focus };
}

/**
 * Opens a step's card in place; another open card closes. Focus goes to the opened card's
 * button: a click does not focus a button in WebKit, so when the other card's panel unmounts
 * with focus in it, focus would drop to the page body. Closing moves focus to the button
 * itself (StepCard `close`), so an equal target set by closeCard does not need to re-fire.
 */
export function openCard(state: EditorState, stepId: string): EditorState {
  if (state.status !== 'ready' || !state.draft?.steps.some((s) => s.id === stepId)) return state;
  return { ...state, openStepId: stepId, focus: { stepId, control: 'step' } };
}

/** Closes the open card; focus goes back to its step. */
export function closeCard(state: EditorState): EditorState {
  if (state.status !== 'ready' || !state.openStepId) return state;
  const { openStepId, ...rest } = state;
  return { ...rest, focus: { stepId: openStepId, control: 'step' } };
}

/** A step time (HH:MM, 24 h) in the locale's format (I18N-05). */
export function formatStepTime(time: string, locale: string): string {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(1970, 0, 1, hours, minutes)),
  );
}
