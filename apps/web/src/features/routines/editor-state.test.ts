// Editor state for hand edits (S-23): one save at a time, the screen shows what the server
// stored, a late answer never changes a newer draft, and focus goes where the parent expects
// it after the edit.
import { CHILD_CONSENT_WORDING_VERSION } from '@picto/i18n';
import { describe, expect, it } from 'vitest';
import type { Child } from '../children/children-api';
import {
  childAdded,
  closePicker,
  closeCard,
  consentGiven,
  conflictLoaded,
  draftArrived,
  focusAfter,
  openCard,
  openPicker,
  patchArrived,
  previewTarget,
  queueEdit,
  queueLayout,
  saveArrived,
  shownLayout,
  startDraft,
  startPatch,
  startSave,
  type EditorState,
  type SaveRequest,
} from './editor-state';
import type { Draft, DraftStep, StepEdit } from './routines-api';

const lukas: Child = {
  id: 'c-lukas',
  nickname: 'Lukas',
  ageBand: null,
  consent: { given: true, wordingVersion: CHILD_CONSENT_WORDING_VERSION },
};

const step = (id: string, label: string): DraftStep => ({
  id,
  conceptId: 'daily.get-up',
  label,
  time: null,
  symbol: { kind: 'set', setId: 'test-set', setVersion: '1.0.0', symbolId: id },
  method: 'hybrid-retrieval',
  candidates: [],
  flagged: false,
  doneBox: false,
  locationCopy: false,
});

const draft = (
  version: number,
  steps = [step('s1', 'A'), step('s2', 'B'), step('s3', 'C')],
): Draft => ({
  id: 'r1',
  version,
  title: 'Ochtend',
  titleFlagged: false,
  locale: 'nl-BE',
  steps,
  symbols: {},
  photos: {},
  layout: null,
  routine: {},
});

const ready = (over: Partial<Extract<EditorState, { status: 'ready' }>> = {}): EditorState => ({
  status: 'ready',
  children: [lukas],
  childId: lukas.id,
  busy: false,
  draft: draft(1),
  ...over,
});

const request = (edit: StepEdit, over: Partial<SaveRequest> = {}): SaveRequest => ({
  draftId: 'r1',
  childId: 'c-lukas',
  baseVersion: 1,
  edit,
  ...over,
});

const rename = request({ op: 'rename', stepId: 's2', label: 'Bee' });
/** An edit whose answer puts focus on the card's button. */
const swap = request({
  op: 'swap',
  stepId: 's2',
  conceptId: 'daily.wait',
  symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'wait' },
});
const readyOf = (s: EditorState) => {
  if (s.status !== 'ready') throw new Error('not ready');
  return s;
};

describe('startSave', () => {
  it('marks the screen as saving and clears the last outcome and picker', () => {
    const before = ready({
      saveError: 'failed',
      justSaved: true,
      focus: { stepId: 's1', control: 'step' },
      picker: { kind: 'swap', stepId: 's1' },
    });
    const s = readyOf(startSave(before, rename));
    expect(s.saving).toBe(true);
    expect(s.saveError).toBeUndefined();
    expect(s.justSaved).toBeFalsy();
    expect(s.focus).toBeUndefined();
    expect(s.picker).toBeUndefined();
  });

  it('refuses a second save while one is running (one edit at a time)', () => {
    const saving = startSave(ready(), rename);
    expect(startSave(saving, request({ op: 'remove', stepId: 's1' }))).toBe(saving);
  });

  it('refuses a save for another draft or child', () => {
    const state = ready();
    expect(startSave(state, { ...rename, draftId: 'r0' })).toBe(state);
    expect(startSave(state, { ...rename, childId: 'c-mila' })).toBe(state);
  });
});

describe('layout choices while a save runs (S-24)', () => {
  const layout = (template: 'now-next' | 'cut-out-cards' | 'horizontal-row') => ({
    template,
    paper: { size: 'A4' as const, orientation: 'portrait' as const },
    options: {},
  });
  const stored = layout('horizontal-row');
  const withLayout = (): EditorState => ready({ draft: { ...draft(1), layout: stored } });
  const layoutRequest = (l: ReturnType<typeof layout>) => request({ op: 'set-layout', layout: l });

  it('shows the stored layout when nothing saves', () => {
    expect(shownLayout(withLayout())).toEqual(stored);
  });

  it('shows the layout being saved, so the next choice builds on it', () => {
    const saving = startSave(withLayout(), layoutRequest(layout('now-next')));
    expect(shownLayout(saving)).toEqual(layout('now-next'));
  });

  it('queues the last choice made while a save runs and shows it', () => {
    const saving = startSave(withLayout(), layoutRequest(layout('now-next')));
    const queued = queueLayout(
      queueLayout(saving, layout('horizontal-row')),
      layout('cut-out-cards'),
    );
    expect(readyOf(queued).queuedLayout).toEqual(layout('cut-out-cards'));
    expect(shownLayout(queued)).toEqual(layout('cut-out-cards'));
    expect(queueLayout(withLayout(), layout('now-next'))).toEqual(withLayout());
  });

  it('keeps the queued choice after a stored save and drops it after a failed one', () => {
    const r = layoutRequest(layout('now-next'));
    const queued = queueLayout(startSave(withLayout(), r), layout('cut-out-cards'));
    const ok = readyOf(
      saveArrived(queued, r, { draft: { ...draft(2), layout: layout('now-next') } }),
    );
    expect(ok.queuedLayout).toEqual(layout('cut-out-cards'));
    const failed = readyOf(saveArrived(queued, r, { error: 'failed' }));
    expect(failed.queuedLayout).toBeUndefined();
    expect(shownLayout(failed)).toEqual(stored);
  });

  it('keeps the first click made while a field saves, and refuses it during other saves', () => {
    const remove = { op: 'remove', stepId: 's2' } as const;
    const field = startSave(withLayout(), request({ op: 'rename', stepId: 's2', label: 'Bee' }));
    const queued = readyOf(queueEdit(queueEdit(field, remove), { op: 'remove', stepId: 's1' }));
    expect(queued.queuedEdit).toEqual(remove);
    const r = request({ op: 'rename', stepId: 's2', label: 'Bee' });
    expect(readyOf(saveArrived(queued, r, { draft: draft(2) })).queuedEdit).toEqual(remove);
    expect(readyOf(saveArrived(queued, r, { error: 'failed' })).queuedEdit).toBeUndefined();
    const layoutSave = startSave(withLayout(), layoutRequest(layout('now-next')));
    expect(readyOf(queueEdit(layoutSave, remove)).queuedEdit).toBeUndefined();
  });

  it('clears the queue when the queued choice starts saving', () => {
    const r = layoutRequest(layout('now-next'));
    const queued = queueLayout(startSave(withLayout(), r), layout('cut-out-cards'));
    const ok = saveArrived(queued, r, { draft: { ...draft(2), layout: layout('now-next') } });
    const next = readyOf(
      startSave(ok, { ...layoutRequest(layout('cut-out-cards')), baseVersion: 2 }),
    );
    expect(next.queuedLayout).toBeUndefined();
    expect(shownLayout(next)).toEqual(layout('cut-out-cards'));
  });
});

describe('previewTarget (S-24)', () => {
  const layout = {
    template: 'now-next' as const,
    paper: { size: 'A4' as const, orientation: 'portrait' as const },
    options: {},
  };
  const withLayout = (): EditorState => ready({ draft: { ...draft(2), layout } });

  it('names the stored version of the routine on screen', () => {
    expect(previewTarget(withLayout())).toEqual({
      childId: 'c-lukas',
      routineId: 'r1',
      version: 2,
    });
  });

  it('waits while a save runs, so no preview is asked for a version about to be replaced', () => {
    const saving = startSave(withLayout(), request({ op: 'set-layout', layout }));
    expect(previewTarget(saving)).toBeUndefined();
  });

  it('has none without a draft or a layout the picker can read', () => {
    expect(previewTarget(ready())).toBeUndefined();
    expect(previewTarget(ready({ draft: draft(2) }))).toBeUndefined();
  });
});

describe('saveArrived', () => {
  it('shows the stored version and marks it saved', () => {
    const stored = draft(2, [step('s1', 'A'), step('s2', 'Bee'), step('s3', 'C')]);
    const s = readyOf(saveArrived(startSave(ready(), swap), swap, { draft: stored }));
    expect(s.draft).toBe(stored);
    expect(s.saving).toBeFalsy();
    expect(s.justSaved).toBe(true);
    expect(s.focus).toEqual({ stepId: 's2', control: 'step' });
  });

  it('applies the save focus while the card open at the start is still open', () => {
    const started = startSave(ready({ openStepId: 's2' }), swap);
    const s = readyOf(saveArrived(started, swap, { draft: draft(2) }));
    expect(s.focus).toEqual({ stepId: 's2', control: 'step' });
    expect(s.openStepId).toBe('s2');
  });

  it('sets no focus target when another card was opened while the save ran', () => {
    const started = startSave(ready({ openStepId: 's2' }), rename);
    const s = readyOf(saveArrived(openCard(started, 's1'), rename, { draft: draft(2) }));
    expect(s.focus).toBeUndefined();
    expect(s.openStepId).toBe('s1');
  });

  it('sets no focus target when a card was opened during a save started with none open', () => {
    const started = startSave(ready(), rename);
    const s = readyOf(saveArrived(openCard(started, 's1'), rename, { draft: draft(2) }));
    expect(s.focus).toBeUndefined();
  });

  it('keeps the steps on screen and shows the error when the save fails', () => {
    const before = startSave(ready(), rename);
    const s = readyOf(saveArrived(before, rename, { error: 'failed' }));
    expect(s.draft).toEqual(draft(1));
    expect(s.saveError).toBe('failed');
    expect(s.saving).toBeFalsy();
  });

  it('records which kind of edit the outcome is for, so it shows where it was made (S-24)', () => {
    const layoutEdit = {
      ...rename,
      edit: {
        op: 'set-layout' as const,
        layout: {
          template: 'now-next' as const,
          paper: { size: 'A4' as const, orientation: 'portrait' as const },
          options: {},
        },
      },
    };
    const failed = readyOf(
      saveArrived(startSave(ready(), layoutEdit), layoutEdit, { error: 'failed' }),
    );
    expect(failed.lastEditOp).toBe('set-layout');
    const saved = readyOf(saveArrived(startSave(ready(), rename), rename, { draft: draft(2) }));
    expect(saved.lastEditOp).toBe('rename');
  });

  it('goes to the login state when the session ended', () => {
    expect(saveArrived(startSave(ready(), rename), rename, { error: 'login-required' })).toEqual({
      status: 'login-required',
    });
  });

  it('ignores an answer for an older draft or another child', () => {
    const newer = ready({ draft: { ...draft(1), id: 'r2' }, saving: true });
    expect(saveArrived(newer, rename, { draft: draft(2) })).toBe(newer);
    const other = ready({ childId: 'c-mila', saving: true });
    expect(saveArrived(other, rename, { draft: draft(2) })).toBe(other);
  });

  it('a new draft request keeps a running save, and its answer then lands on the old draft only', () => {
    const saving = startSave(ready(), rename);
    const busy = startDraft(saving, 'c-lukas');
    const next = draftArrived(busy, { draft: { ...draft(1), id: 'r2' } });
    expect(saveArrived(next, rename, { draft: draft(2) })).toBe(next);
  });
});

describe('conflictLoaded', () => {
  it('shows the latest stored version and keeps the conflict message', () => {
    const conflicted = saveArrived(startSave(ready(), rename), rename, { error: 'conflict' });
    const latest = draft(5);
    const s = readyOf(conflictLoaded(conflicted, rename, latest));
    expect(s.draft).toBe(latest);
    expect(s.saveError).toBe('conflict');
  });

  it('keeps the screen when the latest version could not be read', () => {
    const conflicted = saveArrived(startSave(ready(), rename), rename, { error: 'conflict' });
    expect(conflictLoaded(conflicted, rename, 'failed')).toBe(conflicted);
  });
});

describe('edit by instruction (S-30)', () => {
  const target = { draftId: 'r1', childId: 'c-lukas' };

  it('blocks hand edits while the patch is applied, then shows the stored version', () => {
    const applying = readyOf(startPatch(ready(), target));
    expect(applying.saving).toBe(true);
    expect(startSave(applying, rename)).toBe(applying);
    const stored = draft(2, [step('s1', 'A'), step('s4', 'Zwem'), step('s2', 'B')]);
    const s = readyOf(patchArrived(applying, target, { draft: stored }));
    expect(s.draft).toBe(stored);
    expect(s.saving).toBeUndefined();
    expect(s.justSaved).toBe(true);
  });

  it('keeps a layout chosen during the apply, so the page saves it next', () => {
    const layout = {
      template: 'now-next' as const,
      paper: { size: 'A4' as const, orientation: 'portrait' as const },
      options: {},
    };
    const queued = queueLayout(startPatch(ready(), target), layout);
    const s = readyOf(patchArrived(queued, target, { draft: draft(2) }));
    expect(s.queuedLayout).toEqual(layout);
  });

  it('keeps the steps and unblocks after a failure', () => {
    const s = readyOf(patchArrived(startPatch(ready(), target), target, { error: 'refused' }));
    expect(s.draft?.version).toBe(1);
    expect(s.saving).toBeUndefined();
  });

  it('does not start while a hand edit saves, and ignores an answer for another routine', () => {
    const saving = startSave(ready(), rename);
    expect(startPatch(saving, target)).toBe(saving);
    const other = { draftId: 'r2', childId: 'c-lukas' };
    expect(patchArrived(ready(), other, { draft: draft(9) })).toEqual(ready());
  });

  it('logs out on login-required', () => {
    expect(patchArrived(startPatch(ready(), target), target, { error: 'login-required' })).toEqual({
      status: 'login-required',
    });
  });
});

describe('focusAfter', () => {
  const before = draft(1);
  it('keeps focus on the moved step, on the button that moved it', () => {
    const after = draft(2, [step('s2', 'B'), step('s1', 'A'), step('s3', 'C')]);
    expect(focusAfter({ op: 'move', stepId: 's2', toIndex: 0 }, before, after)).toEqual({
      stepId: 's2',
      control: 'move-up',
    });
    expect(focusAfter({ op: 'move', stepId: 's1', toIndex: 1 }, before, after)).toEqual({
      stepId: 's1',
      control: 'move-down',
    });
  });

  it('moves focus to the step that took the place of a removed one, or the one before', () => {
    const afterMiddle = draft(2, [step('s1', 'A'), step('s3', 'C')]);
    expect(focusAfter({ op: 'remove', stepId: 's2' }, before, afterMiddle)).toEqual({
      stepId: 's3',
      control: 'step',
    });
    const afterLast = draft(2, [step('s1', 'A'), step('s2', 'B')]);
    expect(focusAfter({ op: 'remove', stepId: 's3' }, before, afterLast)).toEqual({
      stepId: 's2',
      control: 'step',
    });
  });

  it('moves focus to a new step', () => {
    const after = draft(2, [...before.steps, step('s4', 'D')]);
    const add: StepEdit = {
      op: 'add',
      index: 3,
      conceptId: 'daily.rest',
      symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
      label: 'D',
    };
    expect(focusAfter(add, before, after)).toEqual({ stepId: 's4', control: 'step' });
  });

  it('leaves focus where the parent went after a name or time saved on leaving the field', () => {
    expect(
      focusAfter({ op: 'rename', stepId: 's1', label: 'Op' }, before, draft(2)),
    ).toBeUndefined();
    expect(
      focusAfter({ op: 'set-time', stepId: 's1', time: '07:15' }, before, draft(2)),
    ).toBeUndefined();
    // "Geen tijd" is inside the time form, which is new after the answer.
    expect(focusAfter({ op: 'set-time', stepId: 's1', time: null }, before, draft(2))).toEqual({
      stepId: 's1',
      control: 'step',
    });
  });

  it('leaves focus on a checkbox after a toggle', () => {
    expect(
      focusAfter({ op: 'set-done-box', stepId: 's1', value: true }, before, draft(2)),
    ).toBeUndefined();
  });

  it('leaves focus on the layout control after a layout choice (S-24)', () => {
    const layout = {
      template: 'now-next' as const,
      paper: { size: 'A4' as const, orientation: 'portrait' as const },
      options: {},
    };
    expect(focusAfter({ op: 'set-layout', layout }, before, draft(2))).toBeUndefined();
  });

  it('leaves focus to the top bar after a title change (issue #70)', () => {
    expect(
      focusAfter({ op: 'set-title', title: 'Ochtend (vakantie)' }, before, draft(2)),
    ).toBeUndefined();
  });
});

describe('picker', () => {
  it('opens and closes the picker for a step or for a new step', () => {
    const open = readyOf(openPicker(ready(), { kind: 'add' }));
    expect(open.picker).toEqual({ kind: 'add' });
    expect(readyOf(closePicker(open)).picker).toBeUndefined();
  });

  it('gives focus back to the button that opened the picker when it closes without a choice', () => {
    const swap = readyOf(closePicker(openPicker(ready(), { kind: 'swap', stepId: 's2' })));
    expect(swap.focus).toEqual({ stepId: 's2', control: 'change-picture' });
    const add = readyOf(closePicker(openPicker(ready(), { kind: 'add' })));
    expect(add.focus).toEqual({ stepId: '', control: 'add' });
  });

  it('opens during a field save and stays open when it lands, but not during other saves', () => {
    const r = request({ op: 'rename', stepId: 's2', label: 'Bee' });
    const open = readyOf(openPicker(startSave(ready(), r), { kind: 'swap', stepId: 's2' }));
    expect(open.picker).toEqual({ kind: 'swap', stepId: 's2' });
    expect(open.saving).toBe(true);
    expect(readyOf(saveArrived(open, r, { draft: draft(2) })).picker).toEqual(open.picker);
    const failed = readyOf(saveArrived(open, r, { error: 'conflict' }));
    expect(failed.picker).toBeUndefined();
    expect(failed.focus).toEqual({ stepId: 's2', control: 'change-picture' });
    const other = startSave(ready(), request({ op: 'remove', stepId: 's1' }));
    expect(readyOf(openPicker(other, { kind: 'add' })).picker).toBeUndefined();
  });

  it('opens the photo picker for a step and gives focus back to its photo button (S-26)', () => {
    const open = readyOf(openPicker(ready(), { kind: 'photo', stepId: 's3' }));
    expect(open.picker).toEqual({ kind: 'photo', stepId: 's3' });
    expect(readyOf(closePicker(open)).focus).toEqual({ stepId: 's3', control: 'use-photo' });
  });

  it('closing after a choice keeps the focus target of the save', () => {
    const saving = startSave(openPicker(ready(), { kind: 'add' }), rename);
    expect(readyOf(closePicker(saving)).focus).toBeUndefined();
  });

  it('does not open the picker while saving an edit other than a field', () => {
    const saving = startSave(ready(), swap);
    expect(openPicker(saving, { kind: 'add' })).toBe(saving);
  });
});

describe('a child added and its consent (story 2, Task 4)', () => {
  const mila: Child = {
    id: 'c-mila',
    nickname: 'Mila',
    ageBand: '3-5',
    consent: { given: false, wordingVersion: CHILD_CONSENT_WORDING_VERSION },
  };

  it('turns "no children" into the type screen for the new child', () => {
    expect(childAdded({ status: 'no-children' }, mila)).toEqual({
      status: 'ready',
      children: [mila],
      childId: 'c-mila',
      busy: false,
    });
  });

  it('adds the child after the others and selects it; the cards of the previous child go', () => {
    const before: EditorState = {
      status: 'ready',
      children: [lukas],
      childId: lukas.id,
      busy: false,
      draft: draft(1),
      error: 'parse-failed',
    };
    expect(childAdded(before, mila)).toEqual({
      status: 'ready',
      children: [lukas, mila],
      childId: 'c-mila',
      busy: false,
    });
  });

  it('only lists the child while a draft runs: the running draft keeps its child', () => {
    const before: EditorState = {
      status: 'ready',
      children: [lukas],
      childId: lukas.id,
      busy: true,
    };
    expect(childAdded(before, mila)).toEqual({ ...before, children: [lukas, mila] });
  });

  it('marks the consent given on that child, whichever child is selected', () => {
    const before: EditorState = {
      status: 'ready',
      children: [lukas, mila],
      childId: lukas.id,
      busy: false,
    };
    const after = consentGiven(before, mila.id);
    expect(after).toEqual({
      ...before,
      children: [lukas, { ...mila, consent: { ...mila.consent, given: true } }],
    });
  });

  it('clears the consent-required error of the selected child once its consent is given', () => {
    const before: EditorState = {
      status: 'ready',
      children: [lukas],
      childId: lukas.id,
      busy: false,
      error: 'consent-required',
    };
    expect(consentGiven(before, lukas.id)).toEqual({ ...before, error: undefined });
    const other: EditorState = { ...before, children: [lukas, mila] };
    expect(consentGiven(other, mila.id)).toMatchObject({ error: 'consent-required' });
  });
});

describe('the open step card (story 3)', () => {
  const openOf = (s: EditorState) => readyOf(s).openStepId;
  const removeS2 = request({ op: 'remove', stepId: 's2' });
  const after = (r: SaveRequest, steps: DraftStep[], from: EditorState) =>
    saveArrived(startSave(from, r), r, { draft: draft(2, steps) });

  it('openCard opens a step, and another one replaces it', () => {
    expect(openOf(openCard(ready(), 's2'))).toBe('s2');
    expect(openOf(openCard(openCard(ready(), 's2'), 's3'))).toBe('s3');
  });

  it('openCard does nothing for an unknown step, without a draft, or when not ready', () => {
    const s = ready();
    expect(openCard(s, 'nope')).toBe(s);
    const noDraft = ready({ draft: undefined });
    expect(openCard(noDraft, 's1')).toBe(noDraft);
    expect(openCard({ status: 'loading' }, 's1')).toEqual({ status: 'loading' });
  });

  it('closeCard closes it and puts focus on the step', () => {
    const s = readyOf(closeCard(openCard(ready(), 's2')));
    expect(s.openStepId).toBeUndefined();
    expect(s.focus).toEqual({ stepId: 's2', control: 'step' });
  });

  it('openCard puts focus on the opened card, so a mouse switch never drops it to the body', () => {
    expect(readyOf(openCard(ready(), 's2')).focus).toEqual({ stepId: 's2', control: 'step' });
    const switched = readyOf(openCard(openCard(ready(), 's2'), 's3'));
    expect(switched.focus).toEqual({ stepId: 's3', control: 'step' });
    expect(readyOf(closeCard(switched)).focus).toEqual({ stepId: 's3', control: 'step' });
  });

  it('closeCard does nothing when no card is open', () => {
    const s = ready();
    expect(closeCard(s)).toBe(s);
  });

  it('stays open while saving and after a saved rename of that step', () => {
    const open = openCard(ready(), 's2');
    expect(openOf(startSave(open, rename))).toBe('s2');
    const saved = after(rename, [step('s1', 'A'), step('s2', 'Bee'), step('s3', 'C')], open);
    expect(openOf(saved)).toBe('s2');
  });

  it('stays open when a save fails', () => {
    const open = openCard(ready(), 's2');
    expect(openOf(saveArrived(startSave(open, rename), rename, { error: 'failed' }))).toBe('s2');
  });

  it('closes when its step is removed, and stays when another step is', () => {
    const left = [step('s1', 'A'), step('s3', 'C')];
    expect(openOf(after(removeS2, left, openCard(ready(), 's2')))).toBeUndefined();
    expect(openOf(after(removeS2, left, openCard(ready(), 's3')))).toBe('s3');
  });

  it('a stored change by instruction keeps it only while the step exists', () => {
    const target = { draftId: 'r1', childId: 'c-lukas' };
    const open = startPatch(openCard(ready(), 's2'), target);
    expect(openOf(patchArrived(open, target, { draft: draft(2) }))).toBe('s2');
    expect(
      openOf(patchArrived(open, target, { draft: draft(2, [step('s1', 'A')]) })),
    ).toBeUndefined();
  });

  it('a new draft clears it', () => {
    const open = openCard(ready(), 's2');
    expect(openOf(draftArrived(open, { draft: { ...draft(1), id: 'r2' } }))).toBeUndefined();
    expect(openOf(startDraft(open, 'c-lukas'))).toBeUndefined();
  });

  it('a child added clears it', () => {
    const mila: Child = { ...lukas, id: 'c-mila', nickname: 'Mila' };
    expect(openOf(childAdded(openCard(ready(), 's2'), mila))).toBeUndefined();
  });
});
