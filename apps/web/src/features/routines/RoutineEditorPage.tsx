import { consentWordingLocale } from '@picto/i18n';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { RoutineBarContext, type RoutineBarInfo } from '@/components/routine-bar';
import { DocumentTitle } from '../../DocumentTitle';
import { fetchChildren, giveConsent, type Child } from '../children/children-api';
import { ConsentBlock } from '../children/ConsentBlock';
import { InlineAddChild } from '../children/InlineAddChild';
import {
  childAdded,
  closeCard,
  closePicker,
  conflictLoaded,
  consentGiven,
  draftArrived,
  editorAddress,
  editorStateAfterChildren,
  newRoutineAddress,
  openPicker,
  patchArrived,
  previewTarget,
  queueEdit,
  queueLayout,
  saveArrived,
  shownLayout,
  startDraft,
  openCard,
  startPatch,
  startSave,
  type EditorState,
  type SaveRequest,
} from './editor-state';
import { deviceCaches } from '../saved/saved-pdfs';
import { browserDownload, latestRun, startLatestExport, type ExportState } from './export-flow';
import { ExportPanel } from './ExportPanel';
import { InstructionPanel } from './InstructionPanel';
import { chooseChild, readLastChild, rememberChild } from './last-child';
import { LayoutPicker } from './LayoutPicker';
import { IDLE, routineDiff, visiblePatchState, type PatchState } from './patch-flow';
import { PhotoPickerDialog } from './PhotoPicker';
import { PreviewPanel } from './PreviewPanel';
import {
  previewOnScreen,
  schedulePreview,
  type PreviewState,
  type StoredPreview,
} from './preview-state';
import {
  applyRoutinePatch,
  createDraft,
  fetchPicker,
  fetchPreview,
  fetchRoutine,
  openRoutine,
  proposePatch,
  saveEdit,
  type PickerItem,
  type StepEdit,
} from './routines-api';
import { StepList, type StepActions } from './StepList';
import { SymbolPickerDialog } from './SymbolPicker';
import { TypeScreen } from './TypeScreen';
import './routine-editor.css';

// Type a routine and see the steps (S-22), then fix any step by hand (S-23). The parent picks
// the child, types the routine and gets the steps with symbol, label and time; an unresolved
// step offers 3 candidates. Every hand edit (a pick, another picture from the visual picker,
// a new name, order or time, a removed or added step, the done box and the extra location
// card) is saved by the API as a new version of the routine (DM-03); one edit saves at a
// time and the screen shows what was stored. The language is the account's: the API reads it
// from the session, so the page sends only the text. Native controls and the kit's keyboard
// menu (the child picker on the type screen), so the whole flow works with a keyboard
// (A11Y-01); focus moves to the steps after a parse and to the edited step after an edit.
// Nicknames and labels sit in <bdi>.
// S-24: below the steps the parent picks template, paper, orientation, colour mode and
// options (each choice is an edit too), and sees the print preview: images of the real PDF
// of the stored version, asked for once the versions stop changing (PDF-07).
// S-25: below the preview the parent exports the PDF of the version on screen: the API stores
// it in the private bucket, the browser downloads it, and a copy stays on this device for
// offline reprints (OFF-01), with the "print at 100 percent" hint (PDF-05).
// S-30: below the steps the parent changes the routine with one sentence ("same as yesterday,
// but swimming after school"); the change is listed before it is stored, and apply stores it
// as the next version (LLM-08, ADR-0018).
// Story 3 (design 6.2): the open step card offers other pictos, found by a picker search for
// its label; the search runs again when the label changes, and an answer for another card or
// an older label never shows.
// D-2: once a routine is stored the address bar names it (`/routines/<id>?child=`), so a
// reload or a return opens the same routine at its latest version.

/** routine.schema.json `$defs.label.maxLength` (code points). */
const MAX_LABEL_LENGTH = 80;

/** Quiet time after the last stored version before the preview is rendered (PDF-07). */
export const PREVIEW_DEBOUNCE_MS = 500;

export interface EditorHandlers extends StepActions {
  onSubmit: (childId: string, text: string) => void;
  onChildChange: (childId: string) => void;
  /** "Add child" in the child picker. */
  onAddChild: () => void;
  onClosePicker: () => void;
}

/** Story 2, Task 4: a child added and its consent given on the type screen. */
export interface ChildSetupHandlers {
  onChildAdded: (child: Child) => void;
  onCancelAddChild: () => void;
  /** Adding a child answered 401. */
  onLoginRequired: () => void;
  onConsent: (childId: string) => void;
}

/** Where the type screen is in adding a child and giving the consent. */
export interface ChildSetup {
  /** The add-child form replaces the picker. */
  adding?: boolean;
  /** The consent request for one child: running, or how it failed. */
  consent?: { childId: string; busy?: boolean; error?: 'failed' | 'outdated' };
  /** One-shot: this child was just added, so focus moves to its consent block. */
  focusConsentOf?: string;
  /** One-shot: the add form was cancelled, so focus returns to the picker. */
  focusPicker?: boolean;
}

/** Ref callback that moves keyboard and screen reader focus to the element. */
const focusElement = (element: HTMLElement | null) => element?.focus();

/**
 * The consent block on the type screen, in the new look. The block has plain elements (the
 * child start page keeps its look), so the container styles them; utilities beat the legacy
 * element rules. Focusable (tabIndex -1), so focus can move here after a child is added.
 */
const CONSENT_CLASSES = [
  'm-0 flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 text-ink sm:p-6',
  '[&_p]:m-0 [&_form]:flex [&_form]:flex-col [&_form]:gap-3 [&_[role=alert]]:text-danger',
  // The checkbox and its label: one row, the label a tap target of at least 3rem (A11Y-01).
  '[&_p:has(>input)]:flex [&_p:has(>input)]:items-center [&_p:has(>input)]:gap-3',
  '[&_input]:size-6 [&_input]:shrink-0 [&_input]:accent-accent',
  '[&_label]:m-0 [&_label]:block [&_label]:min-h-12 [&_label]:flex-1 [&_label]:py-3',
  // A secondary pill: "Make cards" stays the one primary button on the screen.
  '[&_button]:self-start [&_button]:min-h-12 [&_button]:rounded-full [&_button]:border',
  '[&_button]:border-line [&_button]:bg-surface [&_button]:px-5 [&_button]:py-2',
  '[&_button]:text-ink [&_button:hover]:bg-accent-soft [&_button]:focus-visible:outline-accent',
].join(' ');

/** S-30: the change by instruction of the routine on screen. */
export interface InstructionHandlers {
  onPropose: (instruction: string) => void;
  onApplyPatch: () => void;
  onCancelPatch: () => void;
}

const noop = () => undefined;

const BackLink = () => (
  <p>
    <a href="/children">
      <FormattedMessage id="routines.editor.back" />
    </a>
  </p>
);

export function RoutineEditorView({
  state,
  preview = { status: 'idle' },
  exportState = { status: 'idle' },
  onExport = () => undefined,
  patchState = IDLE,
  openResults,
  onPropose = noop,
  onApplyPatch = noop,
  onCancelPatch = noop,
  fetchImpl,
  setup = {},
  onChildAdded = noop,
  onCancelAddChild = noop,
  onLoginRequired = noop,
  onConsent = noop,
  ...handlers
}: EditorHandlers &
  Partial<InstructionHandlers> &
  Partial<ChildSetupHandlers> & {
    state: EditorState;
    /** Story 2, Task 4: adding a child and the consent on the type screen. */
    setup?: ChildSetup;
    preview?: PreviewState;
    /** S-25: the export of the version on screen. */
    exportState?: ExportState;
    onExport?: () => void;
    /** S-30: the change by instruction. */
    patchState?: PatchState;
    /** Story 3: the picker's search results for the open card's label, once they arrived. */
    openResults?: readonly PickerItem[];
    fetchImpl?: typeof fetch;
  }) {
  const { onSubmit, onChildChange, onAddChild } = handlers;
  if (state.status === 'no-children') {
    // The first child is added on the type screen itself; the text box comes after it.
    return (
      <main className="routine-editor">
        <DocumentTitle id="documentTitle.routineEditor" />
        <div className="routine-editor-columns">
          <TypeScreen
            children={[]}
            childId=""
            busy={false}
            onSubmit={onSubmit}
            onChildChange={onChildChange}
            onAddChild={onAddChild}
            addChild={
              <InlineAddChild
                onAdded={onChildAdded}
                onLoginRequired={onLoginRequired}
                fetchImpl={fetchImpl}
              />
            }
          />
        </div>
        <BackLink />
      </main>
    );
  }
  if (state.status !== 'ready') {
    let body;
    if (state.status === 'loading') {
      body = (
        <p aria-busy="true">
          <FormattedMessage id="routines.editor.loading" />
        </p>
      );
    } else if (state.status === 'login-required') {
      body = (
        <p>
          <FormattedMessage id="routines.editor.loginRequired" />{' '}
          <a href="/login">
            <FormattedMessage id="routines.editor.login" />
          </a>
        </p>
      );
    } else {
      // Offline on the start page (S-25, OFF-01): the PDFs saved on this device still open.
      body = (
        <>
          <p role="alert">
            <FormattedMessage id="routines.editor.loadError" />
          </p>
          <p>
            <a href="/saved">
              <FormattedMessage id="nav.saved" />
            </a>
          </p>
        </>
      );
    }
    return (
      <main className="routine-editor">
        <DocumentTitle id="documentTitle.routineEditor" />
        <h1>
          <FormattedMessage id="routines.editor.title" />
        </h1>
        {body}
        <BackLink />
      </main>
    );
  }

  const selected = state.children.find((c) => c.id === state.childId);
  const consentFor = setup.consent?.childId === state.childId ? setup.consent : undefined;
  // A failed layout choice shows at the picker, where it was made.
  const layoutFailed = state.lastEditOp === 'set-layout';
  const layout = shownLayout(state);

  return (
    <main className="routine-editor">
      <DocumentTitle id="documentTitle.routineEditor" />
      {/* One element with or without cards, so the type screen (and its text) stays mounted. */}
      <div className={state.draft ? 'routine-editor-columns with-cards' : 'routine-editor-columns'}>
        <TypeScreen
          children={state.children}
          childId={state.childId}
          busy={state.busy}
          error={state.error}
          onSubmit={onSubmit}
          onChildChange={onChildChange}
          onAddChild={onAddChild}
          consent={
            selected && (!selected.consent.given || state.error === 'consent-required') ? (
              <div
                tabIndex={-1}
                data-consent-block=""
                role="group"
                aria-labelledby={`consent-body-${selected.id}`}
                ref={setup.focusConsentOf === selected.id ? focusElement : undefined}
                className={CONSENT_CLASSES}
              >
                <ConsentBlock
                  child={selected}
                  busy={consentFor?.busy}
                  error={consentFor?.error}
                  onConsent={() => onConsent(selected.id)}
                  bodyId={`consent-body-${selected.id}`}
                />
              </div>
            ) : undefined
          }
          addChild={
            setup.adding ? (
              <InlineAddChild
                onAdded={onChildAdded}
                onLoginRequired={onLoginRequired}
                onCancel={onCancelAddChild}
                fetchImpl={fetchImpl}
              />
            ) : undefined
          }
          focusPicker={setup.focusPicker}
        />
        {state.draft ? (
          <StepList
            draft={state.draft}
            actions={handlers}
            justParsed={state.justParsed}
            // A field save keeps the cards live: a click in the same move is queued (queueEdit).
            saving={state.saving === true && state.savingField === undefined}
            saveError={layoutFailed ? undefined : state.saveError}
            focus={state.focus}
            openStepId={state.openStepId}
            openResults={openResults}
            instruction={
              <InstructionPanel
                state={patchState}
                locale={state.draft.locale}
                disabled={state.saving === true}
                onPropose={onPropose}
                onApply={onApplyPatch}
                onCancel={onCancelPatch}
              />
            }
            // A pending change stays in view: the panel cannot be closed over it.
            instructionPinned={patchState.status === 'busy' || patchState.status === 'proposed'}
          />
        ) : null}
      </div>
      {state.draft && layout ? (
        <div className="routine-editor-print">
          <LayoutPicker
            layout={layout}
            locale={state.draft.locale}
            saving={state.saving}
            saveError={layoutFailed ? state.saveError : undefined}
            onChange={(layout) => handlers.onEdit({ op: 'set-layout', layout })}
          />
          <PreviewPanel state={preview} />
          <ExportPanel state={exportState} disabled={state.saving === true} onExport={onExport} />
        </div>
      ) : null}
      {state.draft && state.picker
        ? picker(state.draft, state.picker, state.childId, handlers, fetchImpl, state.savingField)
        : null}
      <BackLink />
    </main>
  );
}

/**
 * The symbol picker for one step's picture or for a new step at the end, or the photo picker
 * for one step's own photo (S-26).
 */
function picker(
  draft: NonNullable<Extract<EditorState, { status: 'ready' }>['draft']>,
  target: NonNullable<Extract<EditorState, { status: 'ready' }>['picker']>,
  childId: string,
  handlers: EditorHandlers,
  fetchImpl: typeof fetch | undefined,
  savingField?: StepEdit,
) {
  if (target.kind === 'photo') {
    const photoStep = draft.steps.find((s) => s.id === target.stepId);
    if (!photoStep) return null;
    return (
      <PhotoPickerDialog
        childId={childId}
        title={
          <FormattedMessage
            id="routines.photos.title"
            values={{ label: <bdi>{photoStep.label}</bdi> }}
          />
        }
        onChoose={(photoId) => handlers.onEdit({ op: 'set-photo', stepId: photoStep.id, photoId })}
        onClose={handlers.onClosePicker}
        fetchImpl={fetchImpl}
      />
    );
  }
  const step = target.kind === 'swap' ? draft.steps.find((s) => s.id === target.stepId) : undefined;
  const title = step ? (
    <FormattedMessage id="routines.steps.choose" values={{ label: <bdi>{step.label}</bdi> }} />
  ) : (
    <FormattedMessage id="routines.picker.titleAdd" />
  );
  const choose = (item: PickerItem) => {
    if (step) {
      handlers.onEdit({
        op: 'swap',
        stepId: step.id,
        conceptId: item.conceptId,
        symbol: item.symbol,
      });
    } else {
      handlers.onEdit({
        op: 'add',
        index: draft.steps.length,
        conceptId: item.conceptId,
        symbol: item.symbol,
        // The symbol's name is the new step's first label; the parent can rename it.
        label: [...item.name].slice(0, MAX_LABEL_LENGTH).join(''),
      });
    }
  };
  return (
    <SymbolPickerDialog
      locale={draft.locale}
      title={title}
      onChoose={choose}
      onClose={handlers.onClosePicker}
      fetchImpl={fetchImpl}
      // Opened while a new name is being saved: search for that new name.
      initialQuery={
        savingField?.op === 'rename' && savingField.stepId === step?.id
          ? savingField.label
          : (step?.label ?? '')
      }
    />
  );
}

/** The routine for the top bar while its cards are on screen (design 6.2), else undefined. */
export function routineBarInfo(state: EditorState): RoutineBarInfo | undefined {
  if (state.status !== 'ready' || !state.draft) return undefined;
  const child = state.children.find((c) => c.id === state.childId);
  if (!child) return undefined;
  let save: RoutineBarInfo['save'] = 'idle';
  if (state.saving) save = 'saving';
  else if (state.justSaved) save = 'saved';
  return {
    routineId: state.draft.id,
    nickname: child.nickname,
    title: state.draft.title,
    titleFlagged: state.draft.titleFlagged,
    save,
  };
}

/**
 * Shows the routine on screen in the top bar and clears it when the editor goes. The effect
 * hangs on the values, not the object, and sets without clearing in between, so the bar's
 * status line stays mounted and each change of it is announced.
 */
function useRoutineBar(state: EditorState, onRename: (title: string) => void) {
  const { setRoutineBar } = useContext(RoutineBarContext);
  const info = routineBarInfo(state);
  const routineId = info?.routineId;
  const nickname = info?.nickname;
  const title = info?.title;
  const titleFlagged = info?.titleFlagged;
  const save = info?.save;
  useEffect(() => {
    setRoutineBar(
      routineId === undefined || nickname === undefined || title === undefined
        ? undefined
        : {
            routineId,
            nickname,
            title,
            titleFlagged: titleFlagged === true,
            save: save ?? 'idle',
            onRename,
          },
    );
  }, [setRoutineBar, routineId, nickname, title, titleFlagged, save, onRename]);
  useEffect(() => () => setRoutineBar(undefined), [setRoutineBar]);
}

export function RoutineEditorPage({
  childId,
  routineId,
  fetchImpl,
  onAddress,
}: {
  /**
   * The child from the address (`?child=`), preselected when it is the parent's; else the
   * child last used on this device. Read on mount only.
   */
  childId?: string;
  /**
   * A saved routine to open (S-29): its latest version is loaded for `childId`. Read on mount
   * only: the address the editor reports itself must not reload what is on screen.
   */
  routineId?: string;
  fetchImpl?: typeof fetch;
  /**
   * The editor's address changed: the stored routine on screen, or a new routine for another
   * child. The router shows it in the address bar (replacing the entry, design 6.4).
   */
  onAddress?: (address: string) => void;
}) {
  const [state, setState] = useState<EditorState>({ status: 'loading' });
  const [opened] = useState(() => ({ childId, routineId }));
  // The language of the consent wording on screen, stored with the consent (PRV-02).
  const locale = consentWordingLocale(useIntl().locale);
  const [setup, setSetup] = useState<ChildSetup>({});

  useEffect(() => {
    let active = true;
    fetchChildren(fetchImpl).then(
      (children) => {
        if (!active) return;
        const preferred =
          children === 'login-required'
            ? undefined
            : chooseChild(children, opened.childId, readLastChild());
        const ready = editorStateAfterChildren(children, preferred);
        // A child from the address is the child on this device too (New routine keeps it).
        if (ready.status === 'ready') rememberChild(ready.childId);
        const routineId = opened.routineId;
        setState(ready);
        if (routineId === undefined || ready.status !== 'ready') return;
        // A saved routine arrives like a parsed draft: the steps show and focus moves to them.
        setState((s) => startDraft(s, ready.childId));
        void openRoutine(ready.childId, routineId, fetchImpl).then(
          (result) => active && setState((s) => draftArrived(s, result)),
        );
      },
      () => active && setState({ status: 'error' }),
    );
    return () => {
      active = false;
    };
  }, [opened, fetchImpl]);

  // The latest state for the edit handler, so one handler serves every render and a second
  // edit while one saves is refused on the state it would change.
  const current = useRef(state);
  useEffect(() => {
    current.current = state;
  }, [state]);

  const onSubmit = useCallback(
    (chosen: string, text: string) => {
      // Marked busy at once, so a second submit in the same frame sends no second draft.
      const s = current.current;
      if (s.status !== 'ready' || s.busy) return;
      rememberChild(chosen);
      current.current = startDraft(s, chosen);
      setState((prev) => startDraft(prev, chosen));
      void createDraft(chosen, text, fetchImpl).then((result) =>
        setState((prev) => draftArrived(prev, result)),
      );
    },
    [fetchImpl],
  );

  // The latest address callback, so a new closure from the route does not report again.
  const reportAddress = useRef(onAddress);
  useEffect(() => {
    reportAddress.current = onAddress;
  }, [onAddress]);

  // Once a routine is stored the address names it (D-2), so a reload opens it again.
  const address = editorAddress(state);
  useEffect(() => {
    if (address !== undefined) reportAddress.current?.(address);
  }, [address]);

  // Another child: the steps on screen were made for the previous one, so they go, and the
  // address is a new routine for that child again.
  const onChildChange = useCallback((chosen: string) => {
    const s = current.current;
    if (s.status !== 'ready' || s.busy) return;
    rememberChild(chosen);
    reportAddress.current?.(newRoutineAddress(chosen));
    // A running consent request stays known; the one-shot focus markers go.
    setSetup((prev) => (prev.consent ? { consent: prev.consent } : {}));
    setState((prev) =>
      prev.status === 'ready' && !prev.busy
        ? { status: 'ready', children: prev.children, childId: chosen, busy: false }
        : prev,
    );
  }, []);

  // Story 2, Task 4: "Add child" in the picker opens the form in its place.
  const onAddChild = useCallback(() => {
    const s = current.current;
    if (s.status !== 'ready' || s.busy) return;
    setSetup((prev) => ({ consent: prev.consent, adding: true }));
  }, []);

  const onCancelAddChild = useCallback(() => {
    setSetup((prev) => ({ consent: prev.consent, focusPicker: true }));
  }, []);

  // The new child is selected and remembered like a picked one (unless a draft runs for the
  // previous child); it has no consent yet, so focus moves to its consent block.
  const onChildAdded = useCallback((child: Child) => {
    const s = current.current;
    const selects = s.status === 'no-children' || (s.status === 'ready' && !s.busy);
    current.current = childAdded(s, child);
    setState((prev) => childAdded(prev, child));
    if (selects) {
      rememberChild(child.id);
      reportAddress.current?.(newRoutineAddress(child.id));
    }
    setSetup((prev) => ({
      consent: prev.consent,
      ...(selects && !child.consent.given ? { focusConsentOf: child.id } : {}),
    }));
  }, []);

  const onLoginRequired = useCallback(() => setState({ status: 'login-required' }), []);

  // The consent on the type screen: the same request and wording as the child start page.
  // "Make cards" is pressed again afterwards; nothing is sent on its own.
  const consentRunning = useRef(false);
  const onConsent = useCallback(
    (childId: string) => {
      if (consentRunning.current) return;
      consentRunning.current = true;
      setSetup((prev) => ({ ...prev, consent: { childId, busy: true } }));
      void giveConsent(childId, locale, fetchImpl).then((result) => {
        consentRunning.current = false;
        if (result === 'given') {
          // The block goes with the focused button in it: focus moves on to the text box.
          const active = document.activeElement;
          if (!active || active === document.body || active.closest('[data-consent-block]')) {
            document.getElementById('routine-text')?.focus();
          }
          current.current = consentGiven(current.current, childId);
          setState((prev) => consentGiven(prev, childId));
          setSetup((prev) => ({ ...prev, consent: undefined, focusConsentOf: undefined }));
          return;
        }
        if (result === 'login-required') {
          setState({ status: 'login-required' });
          return;
        }
        setSetup((prev) => ({
          ...prev,
          consent: { childId, error: result === 'outdated' ? 'outdated' : 'failed' },
        }));
      });
    },
    [locale, fetchImpl],
  );

  const onEdit = useCallback(
    function save(edit: StepEdit) {
      const s = current.current;
      if (s.status !== 'ready' || !s.draft) return;
      if (s.saving) {
        // A layout choice waits for the running save and is saved after it; others are refused.
        if (edit.op === 'set-layout') {
          current.current = queueLayout(s, edit.layout);
          setState((prev) => queueLayout(prev, edit.layout));
        } else {
          // A click right after leaving a field: saved once the field is stored.
          current.current = queueEdit(s, edit);
          setState((prev) => queueEdit(prev, edit));
        }
        return;
      }
      const request: SaveRequest = {
        draftId: s.draft.id,
        childId: s.childId,
        baseVersion: s.draft.version,
        edit,
      };
      // Marked at once, so a quick second click in the same frame is refused too.
      current.current = startSave(s, request);
      setState((prev) => startSave(prev, request));
      void saveEdit(request.childId, request.draftId, request.baseVersion, edit, fetchImpl).then(
        (result) => {
          const after = saveArrived(current.current, request, result);
          current.current = after;
          setState((prev) => saveArrived(prev, request, result));
          // The layout chosen meanwhile is saved now, on the version just stored.
          // The click made while a field was saved goes first; a queued layout waits for it.
          if (after.status === 'ready' && after.queuedEdit) {
            save(after.queuedEdit);
          } else if (after.status === 'ready' && after.queuedLayout) {
            save({ op: 'set-layout', layout: after.queuedLayout });
          }
          // Another window stored a newer version: show it, so the next edit is made on it.
          if ('error' in result && result.error === 'conflict') {
            void fetchRoutine(request.childId, request.draftId, fetchImpl).then((latest) =>
              setState((prev) => conflictLoaded(prev, request, latest)),
            );
          }
        },
      );
    },
    [fetchImpl],
  );
  const onRename = useCallback((title: string) => onEdit({ op: 'set-title', title }), [onEdit]);
  useRoutineBar(state, onRename);

  // The preview follows the stored version on screen: it shows "updating" at once (derived
  // below) and asks the server once no new version arrived for PREVIEW_DEBOUNCE_MS
  // (schedulePreview). A newer version cancels the timer and aborts the request in flight,
  // whose answer never lands. The stored state is keyed by child and routine, so another
  // child's pages never show.
  const [stored, setStored] = useState<StoredPreview>();
  const shownDraft = state.status === 'ready' && state.draft?.layout ? state.draft : undefined;
  const previewChild = state.status === 'ready' ? state.childId : undefined;
  const previewRoutine = shownDraft?.id;
  const previewVersion = shownDraft?.version;
  const routineKey =
    previewChild !== undefined && previewRoutine !== undefined
      ? `${previewChild}/${previewRoutine}`
      : undefined;
  const preview = previewOnScreen(stored, routineKey, previewVersion);

  // Nothing is asked while a save runs (previewTarget); the timer starts once it settled.
  const target = previewTarget(state);
  const targetChild = target?.childId;
  const targetRoutine = target?.routineId;
  const targetVersion = target?.version;
  useEffect(() => {
    if (targetChild === undefined || targetRoutine === undefined || !targetVersion) return;
    return schedulePreview({
      routine: `${targetChild}/${targetRoutine}`,
      version: targetVersion,
      delayMs: PREVIEW_DEBOUNCE_MS,
      fetch: (signal) => fetchPreview(targetChild, targetRoutine, targetVersion, fetchImpl, signal),
      update: setStored,
    });
  }, [targetChild, targetRoutine, targetVersion, fetchImpl]);

  // The export answers for the version it was asked for; a newer version on screen clears it.
  const [exported, setExported] = useState<{ key: string; state: ExportState }>();
  const exportKey = routineKey !== undefined ? `${routineKey}/${previewVersion}` : undefined;
  const exportState: ExportState =
    exported && exported.key === exportKey ? exported.state : { status: 'idle' };
  const exportRuns = useRef(latestRun());
  const onExport = useCallback(() => {
    const s = current.current;
    if (s.status !== 'ready' || !s.draft || s.saving) return;
    const key = `${s.childId}/${s.draft.id}/${s.draft.version}`;
    // Only the latest run, and only while its version is still the one on screen.
    const stillShown = () => {
      const now = current.current;
      return (
        now.status === 'ready' && `${now.childId}/${now.draft?.id}/${now.draft?.version}` === key
      );
    };
    setExported({ key, state: { status: 'busy' } });
    void startLatestExport(
      exportRuns.current,
      {
        childId: s.childId,
        routineId: s.draft.id,
        version: s.draft.version,
        title: s.draft.title,
        fetchImpl,
        storage: deviceCaches(),
        download: browserDownload,
      },
      stillShown,
      (done) => setExported({ key, state: done }),
    );
  }, [fetchImpl]);

  // Story 3: the open card's other pictos come from a picker search for its label. The answer
  // is kept with the locale, step and label it was asked for, so an answer for another card, or for
  // the label before a rename, never shows; while it runs, or when it failed, the slot is
  // empty ("Meer…" still opens the picker).
  const openStep =
    state.status === 'ready' && state.openStepId
      ? state.draft?.steps.find((s) => s.id === state.openStepId)
      : undefined;
  const searchLocale = state.status === 'ready' ? state.draft?.locale : undefined;
  const openStepId = openStep?.id;
  const openLabel = openStep?.label;
  const [found, setFound] = useState<{ key: string; results: readonly PickerItem[] }>();
  useEffect(() => {
    if (openStepId === undefined || openLabel === undefined || searchLocale === undefined) return;
    const key = JSON.stringify([searchLocale, openStepId, openLabel]);
    let current = true;
    void fetchPicker(searchLocale, { q: openLabel }, fetchImpl).then((answer) => {
      if (current) setFound({ key, results: answer === 'failed' ? [] : answer.results });
    });
    return () => {
      current = false;
    };
  }, [openStepId, openLabel, searchLocale, fetchImpl]);
  const openResults =
    found && found.key === JSON.stringify([searchLocale, openStepId, openLabel])
      ? found.results
      : undefined;

  // S-30: the change by instruction belongs to the routine on screen; a proposal is shown only
  // while the version it was made on is still the one on screen (a hand edit drops it).
  const [patch, setPatch] = useState<{ key: string; state: PatchState }>();
  const patchRef = useRef(patch);
  const updatePatch = useCallback((next: { key: string; state: PatchState }) => {
    patchRef.current = next;
    setPatch(next);
  }, []);
  const routineOnScreen =
    state.status === 'ready' && state.draft ? `${state.childId}/${state.draft.id}` : undefined;
  const patchState = visiblePatchState(
    patch,
    routineOnScreen,
    state.status === 'ready' ? state.draft?.version : undefined,
  );

  const onPropose = useCallback(
    (raw: string) => {
      const s = current.current;
      if (s.status !== 'ready' || !s.draft || s.saving) return;
      const key = `${s.childId}/${s.draft.id}`;
      const instruction = raw.normalize('NFC').trim();
      if (instruction === '') {
        updatePatch({ key, state: { status: 'error', error: 'invalid' } });
        return;
      }
      const before = s.draft;
      updatePatch({ key, state: { status: 'busy' } });
      void proposePatch(s.childId, before.id, before.version, instruction, fetchImpl).then(
        (result) => {
          if (patchRef.current?.key !== key) return;
          if ('error' in result && result.error === 'login-required') {
            setState({ status: 'login-required' });
          }
          updatePatch({
            key,
            state:
              'proposal' in result
                ? {
                    status: 'proposed',
                    proposal: result.proposal,
                    diff: routineDiff(before, result.proposal.after),
                    applying: false,
                  }
                : { status: 'error', error: result.error },
          });
        },
      );
    },
    [fetchImpl, updatePatch],
  );

  const onApplyPatch = useCallback(() => {
    const s = current.current;
    const p = patchRef.current;
    if (s.status !== 'ready' || !s.draft || s.saving || p?.state.status !== 'proposed') return;
    const { key } = p;
    const { proposal } = p.state;
    const target = { draftId: s.draft.id, childId: s.childId };
    current.current = startPatch(s, target);
    setState((prev) => startPatch(prev, target));
    updatePatch({ key, state: { ...p.state, applying: true } });
    void applyRoutinePatch(target.childId, target.draftId, proposal, fetchImpl).then((result) => {
      const after = patchArrived(current.current, target, result);
      current.current = after;
      setState((prev) => patchArrived(prev, target, result));
      // A layout chosen during the apply is saved now, on the version just stored.
      if (after.status === 'ready' && after.queuedLayout) {
        onEdit({ op: 'set-layout', layout: after.queuedLayout });
      }
      updatePatch({
        key,
        state:
          'draft' in result
            ? { status: 'applied', version: result.draft.version }
            : { status: 'error', error: result.error },
      });
      // The routine changed elsewhere, or the patch no longer fits it: show the latest version.
      if ('error' in result && (result.error === 'conflict' || result.error === 'refused')) {
        void fetchRoutine(target.childId, target.draftId, fetchImpl).then((latest) =>
          setState((prev) => conflictLoaded(prev, target, latest)),
        );
      }
    });
  }, [fetchImpl, updatePatch, onEdit]);

  const onCancelPatch = useCallback(() => {
    const p = patchRef.current;
    if (p && !(p.state.status === 'proposed' && p.state.applying)) {
      updatePatch({ key: p.key, state: IDLE });
    }
  }, [updatePatch]);

  return (
    <RoutineEditorView
      state={state}
      preview={preview}
      exportState={exportState}
      onExport={onExport}
      patchState={patchState}
      openResults={openResults}
      onPropose={onPropose}
      onApplyPatch={onApplyPatch}
      onCancelPatch={onCancelPatch}
      fetchImpl={fetchImpl}
      onSubmit={onSubmit}
      onChildChange={onChildChange}
      onAddChild={onAddChild}
      setup={setup}
      onChildAdded={onChildAdded}
      onCancelAddChild={onCancelAddChild}
      onLoginRequired={onLoginRequired}
      onConsent={onConsent}
      onEdit={onEdit}
      onOpenPicker={(target) => setState((s) => openPicker(s, target))}
      onClosePicker={() => setState(closePicker)}
      onOpenCard={(stepId) => setState((s) => openCard(s, stepId))}
      onCloseCard={() => setState(closeCard)}
    />
  );
}
