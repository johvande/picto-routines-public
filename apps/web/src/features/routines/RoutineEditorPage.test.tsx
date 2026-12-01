import { CHILD_CONSENT_WORDING_VERSION, getMessages } from '@picto/i18n';
import { readFileSync } from 'node:fs';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { titleTag } from '../../test-support/titles';
import type { Child } from '../children/children-api';
import {
  draftArrived,
  editorAddress,
  editorStateAfterChildren,
  newRoutineAddress,
  startDraft,
  formatStepTime,
  type EditorState,
} from './editor-state';
import { LayoutPicker } from './LayoutPicker';
import { ExportPanel } from './ExportPanel';
import { PreviewPanel } from './PreviewPanel';
import {
  PREVIEW_DEBOUNCE_MS,
  RoutineEditorView,
  routineBarInfo,
  type EditorHandlers,
} from './RoutineEditorPage';
import { Button } from '@/components/ui/button';
import { PictoChoices } from './PictoChoices';
import { StepCard } from './StepCard';
import { DragHandle } from './DragHandle';
import { StepList, type StepActions } from './StepList';
import { TypeScreen } from './TypeScreen';
import { symbolKey, type Draft } from './routines-api';

const nl = getMessages('nl-BE');

const child = (id: string, nickname: string, given = true): Child => ({
  id,
  nickname,
  ageBand: null,
  consent: { given, wordingVersion: CHILD_CONSENT_WORDING_VERSION },
});
const lukas = child('c-lukas', 'Lukas');
const mila = child('c-mila', 'Mila', false);

const set = (symbolId: string) => ({ setId: 'test-set', setVersion: '1.0.0', symbolId });

const draft: Draft = {
  id: 'r1',
  version: 1,
  title: 'Ochtend',
  titleFlagged: false,
  locale: 'nl-BE',
  steps: [
    {
      id: 's1',
      conceptId: 'daily.get-up',
      label: 'Opstaan',
      time: '07:00',
      symbol: { kind: 'set', ...set('up') },
      method: 'hybrid-retrieval',
      candidates: [],
      flagged: false,
      doneBox: true,
      locationCopy: false,
    },
    {
      id: 's2',
      conceptId: 'daily.wait',
      label: 'Piano oefenen',
      time: null,
      symbol: { kind: 'unresolved' },
      method: 'hybrid-retrieval',
      candidates: [
        { conceptId: 'daily.wait', symbol: set('wait') },
        { conceptId: 'daily.rest', symbol: set('rest') },
        { conceptId: 'play.free-play', symbol: set('play') },
      ],
      flagged: true,
      doneBox: false,
      locationCopy: true,
    },
  ],
  symbols: {
    [symbolKey(set('up'))]: { name: 'opstaan', imageUrl: 'https://symbols.example/up.svg' },
    [symbolKey(set('wait'))]: { name: 'wachten', imageUrl: 'https://symbols.example/wait.svg' },
    [symbolKey(set('rest'))]: { name: 'rusten', imageUrl: null },
    [symbolKey(set('play'))]: { name: 'spelen', imageUrl: null },
  },
  photos: {},
  layout: null,
  routine: {},
};

const ready = (
  overrides: Partial<Extract<EditorState, { status: 'ready' }>> = {},
): EditorState => ({
  status: 'ready',
  children: [lukas, mila],
  childId: lukas.id,
  busy: false,
  ...overrides,
});

const noop = () => {};
const actions = (over: Partial<StepActions> = {}): StepActions => ({
  onEdit: noop,
  onOpenPicker: noop,
  onOpenCard: noop,
  onCloseCard: noop,
  ...over,
});
const handlers: EditorHandlers = {
  onSubmit: noop,
  onChildChange: noop,
  onAddChild: noop,
  onClosePicker: noop,
  ...actions(),
};

const render = (state: EditorState) =>
  renderToStaticMarkup(
    <I18nProvider>
      <RoutineEditorView state={state} {...handlers} />
    </I18nProvider>,
  );

const msg = (id: keyof typeof nl) => nl[id];
/** A message as a literal in a regular expression. */
const re = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every host element of `type` in a rendered tree (no components). */
function findAll(node: ReactNode, type: string): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return (node as ReactNode[]).flatMap((n) => findAll(n, type));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const own = node.type === type ? [node] : [];
  return [...own, ...findAll(node.props['children'] as ReactNode, type)];
}

/** The text of a rendered tree, with FormattedMessage ids as `{id}` markers. */
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return (node as ReactNode[]).map(textOf).join('');
  if (!isValidElement<Record<string, unknown>>(node)) return '';
  const id = node.props['id'];
  if (typeof node.type !== 'string' && typeof id === 'string') return `{${id}}`;
  return textOf(node.props['children'] as ReactNode);
}

describe('RoutineEditorView: the type screen (criterion 1)', () => {
  // The type screen itself is tested in TypeScreen.test.tsx; here, what the view gives it.
  it('shows the type screen for the selected child, with one <h1> and the editor title tag', () => {
    const html = render(ready());
    expect(html).toMatch(/<textarea[^>]*id="routine-text"[^>]*name="text"/);
    expect(html).toContain(`Voor: <bdi>Lukas</bdi>`);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toMatch(/<h1[^>]*>Wat staat er op het programma voor <bdi>Lukas<\/bdi>\?<\/h1>/);
    expect(html).not.toContain(`<h1>${msg('routines.editor.title')}</h1>`);
    expect(html).toContain(titleTag(nl, 'documentTitle.routineEditor'));
  });

  it('passes busy and the draft error on', () => {
    const html = render(ready({ busy: true, error: 'parse-failed' }));
    expect(html).toMatch(/<form[^>]*aria-busy="true"/);
    expect(html).toContain(msg('routines.editor.busy'));
    expect(html).toContain(msg('routines.error.parseFailed').replaceAll("'", '&#x27;'));
  });

  it('has no locale picker: the API uses the account locale', () => {
    const html = render(ready());
    expect(html).not.toMatch(/name="locale"/);
  });

  it('shows the consent inline for a child without consent, above the heading', () => {
    const html = render(ready({ childId: mila.id }));
    const consent = html.indexOf('id="child-consent"');
    expect(consent).toBeGreaterThan(-1);
    expect(consent).toBeLessThan(html.indexOf('<h1'));
    expect(html).toContain(
      msg('children.consent.body').replaceAll('{nickname}', '<bdi>Mila</bdi>'),
    );
    expect(html).toMatch(/<div tabindex="-1" data-consent-block=""/);
    // The focused container is a group named by the consent text.
    const labelledBy = /<div[^>]*data-consent-block=""[^>]*aria-labelledby="([^"]+)"/.exec(
      html,
    )?.[1];
    expect(html).toMatch(/<div[^>]*data-consent-block=""[^>]*role="group"/);
    expect(labelledBy).toBeDefined();
    expect(html).toMatch(new RegExp(`<p id="${labelledBy}"[^>]*>`));
    expect(html).not.toContain('href="/children/c-mila/start"');
  });

  it('shows no consent for a child with consent, unless a draft was refused for it', () => {
    expect(render(ready())).not.toContain('id="child-consent"');
    expect(render(ready({ error: 'consent-required' }))).toContain('id="child-consent"');
  });

  it('moves focus to the consent block of a child just added, once', () => {
    const view = (focusConsentOf?: string) =>
      RoutineEditorView({
        state: ready({ childId: mila.id }),
        setup: { focusConsentOf },
        ...handlers,
      });
    // The block sits in the type screen's consent slot.
    const ref = (tree: ReactNode) => {
      const columns = findAll(tree, 'div').find(
        (d) => d.props['className'] === 'routine-editor-columns',
      );
      const screen = (columns?.props['children'] as ReactNode[] | undefined)?.find(
        (c) => isValidElement<Record<string, unknown>>(c) && c.type === TypeScreen,
      ) as ReactElement<Record<string, unknown>> | undefined;
      const slot = screen?.props['consent'] as ReactElement<Record<string, unknown>> | undefined;
      expect(slot?.props['data-consent-block']).toBe('');
      return slot?.props['ref'];
    };
    const focus = vi.fn();
    (ref(view(mila.id)) as (el: { focus: () => void } | null) => void)({ focus });
    expect(focus).toHaveBeenCalledTimes(1);
    expect(ref(view())).toBeUndefined();
  });

  it('shows the consent error and the running request of the selected child only', () => {
    expect(render(ready({ childId: mila.id }))).not.toContain(msg('children.consent.outdated'));
    const html = renderToStaticMarkup(
      <I18nProvider>
        <RoutineEditorView
          state={ready({ childId: mila.id })}
          setup={{ consent: { childId: mila.id, error: 'outdated' } }}
          {...handlers}
        />
      </I18nProvider>,
    );
    expect(html).toContain(msg('children.consent.outdated'));
    const other = renderToStaticMarkup(
      <I18nProvider>
        <RoutineEditorView
          state={ready({ childId: mila.id })}
          setup={{ consent: { childId: lukas.id, error: 'outdated' } }}
          {...handlers}
        />
      </I18nProvider>,
    );
    expect(other).not.toContain(msg('children.consent.outdated'));
  });

  it('swaps the picker for the add-child form while adding; the text box stays', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <RoutineEditorView state={ready()} setup={{ adding: true }} {...handlers} />
      </I18nProvider>,
    );
    expect(html).toContain('id="add-child-nickname"');
    expect(html).toContain(msg('type.addChild.cancel'));
    expect(html).not.toContain('aria-haspopup="menu"');
    expect(html).toMatch(/<textarea[^>]*id="routine-text"/);
  });

  it('without children: the type screen asks who it is for and shows the add form', () => {
    const html = render({ status: 'no-children' });
    expect(html).toMatch(new RegExp(`<h1[^>]*>${re(msg('type.headingNoChild'))}</h1>`));
    expect(html).toContain('id="add-child-nickname"');
    expect(html).not.toContain(msg('type.addChild.cancel'));
    expect(html).not.toContain('<textarea');
    expect(html).toContain(titleTag(nl, 'documentTitle.routineEditor'));
  });

  it.each([
    [{ status: 'loading' }, 'routines.editor.loading'],
    [{ status: 'login-required' }, 'routines.editor.loginRequired'],
    [{ status: 'error' }, 'routines.editor.loadError'],
  ] as const)('%j shows its message', (state, id) => {
    expect(render(state)).toContain(msg(id));
  });

  it('offers the PDFs saved on this device when the children cannot load (S-25, OFF-01)', () => {
    expect(render({ status: 'error' })).toContain(
      `<a href="/saved">${msg('nav.saved').replaceAll("'", '&#x27;')}</a>`,
    );
  });
});

// One card's markup and tools are tested in StepCard.test.tsx; here, the list around them.
describe('StepList: the cards, the title and the save status (S-22, S-23)', () => {
  const list = (props: Partial<Parameters<typeof StepList>[0]> = {}) =>
    StepList({ draft, actions: actions(), ...props });
  const html = (props: Partial<Parameters<typeof StepList>[0]> = {}) =>
    renderToStaticMarkup(<I18nProvider>{list(props)}</I18nProvider>);
  const cards = (props: Partial<Parameters<typeof StepList>[0]> = {}) =>
    findAll(list(props), StepCard as unknown as string);
  const click = (el: ReactElement<Record<string, unknown>> | undefined) =>
    (el?.props['onClick'] as () => void)();
  const addButton = (props: Partial<Parameters<typeof StepList>[0]> = {}) =>
    findAll(list(props), Button as unknown as string).find((b) =>
      textOf(b).includes('{routines.steps.add}'),
    );

  it('lists the steps as cards in order, in a list named by the heading', () => {
    const out = html();
    expect(out).toMatch(/<ol aria-labelledby="routine-steps-title"[^>]*>/);
    expect(out.indexOf('>Opstaan</bdi>')).toBeLessThan(out.indexOf('>Piano oefenen</bdi>'));
    expect(cards().map((c) => c.props['index'])).toEqual([0, 1]);
    expect(cards().map((c) => c.props['last'])).toEqual([1, 1]);
  });

  it('opens only the card of the open step', () => {
    expect(cards({ openStepId: 's2' }).map((c) => c.props['open'])).toEqual([false, true]);
    expect(cards().map((c) => c.props['open'])).toEqual([false, false]);
  });

  it('gives the open card its other pictos from the search, without its current one', () => {
    const item = (symbolId: string, name: string) => ({
      conceptId: `c.${symbolId}`,
      category: 'daily',
      symbol: set(symbolId),
      name,
      imageUrl: symbolId === 'a' ? 'https://symbols.example/a.svg' : null,
    });
    const openResults = [item('a', 'Ander'), item('up', 'Opstaan'), item('b', 'Bed')];
    const onEdit = vi.fn();
    const [first, second] = cards({ openStepId: 's1', openResults, actions: actions({ onEdit }) });
    expect(second?.props['alternatives']).toBeUndefined();
    const slot = first?.props['alternatives'] as ReactElement<Record<string, unknown>>;
    expect(slot.type).toBe(PictoChoices);
    expect(slot.props['choices']).toEqual([
      { key: symbolKey(set('a')), name: 'Ander', imageUrl: 'https://symbols.example/a.svg' },
      { key: symbolKey(set('b')), name: 'Bed', imageUrl: null },
    ]);
    expect(slot.props['tone']).toBeUndefined();
    expect(
      renderToStaticMarkup(<I18nProvider>{slot.props['legend'] as ReactNode}</I18nProvider>),
    ).toBe('Andere prenten voor <bdi>Opstaan</bdi>');
    (slot.props['onChoose'] as (key: string) => void)(symbolKey(set('b')));
    expect(onEdit).toHaveBeenCalledWith({
      op: 'swap',
      stepId: 's1',
      conceptId: 'c.b',
      symbol: set('b'),
    });
    const saving = cards({ openStepId: 's1', openResults, saving: true })[0];
    expect((saving?.props['alternatives'] as typeof slot).props['saving']).toBe(true);
  });

  it('gives each card a drag handle that moves the step, and does nothing while saving', () => {
    const onEdit = vi.fn();
    const handles = cards({ actions: actions({ onEdit }) }).map(
      (c) => c.props['handle'] as ReactElement<Record<string, unknown>>,
    );
    expect(handles.map((h) => h.type)).toEqual([DragHandle, DragHandle]);
    expect(handles.map((h) => [h.props['label'], h.props['index'], h.props['disabled']])).toEqual([
      ['Opstaan', 0, false],
      ['Piano oefenen', 1, false],
    ]);
    const dragTo = (h: ReactElement<Record<string, unknown>> | undefined, toIndex: number) =>
      (h?.props['onDragTo'] as (toIndex: number) => void)(toIndex);
    dragTo(handles[1], 0);
    dragTo(handles[0], 0);
    expect(onEdit.mock.calls).toEqual([[{ op: 'move', stepId: 's2', toIndex: 0 }]]);

    const saving = cards({ saving: true, actions: actions({ onEdit }) }).map(
      (c) => c.props['handle'] as ReactElement<Record<string, unknown>>,
    );
    expect(saving.map((h) => h.props['disabled'])).toEqual([true, true]);
    dragTo(saving[1], 0);
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('renders the handle hidden from screen readers, out of the tab order', () => {
    expect(html()).toMatch(
      /<div data-slot="drag-handle" aria-hidden="true" tabindex="-1" title="\u2068Opstaan\u2069 verslepen"/,
    );
  });

  it('leaves the slot empty without results, or with only the current picto', () => {
    expect(cards({ openStepId: 's1' })[0]?.props['alternatives']).toBeUndefined();
    expect(cards({ openStepId: 's1', openResults: [] })[0]?.props['alternatives']).toBeUndefined();
    const current = [
      { conceptId: 'c', category: 'd', symbol: set('up'), name: 'x', imageUrl: null },
    ];
    expect(
      cards({ openStepId: 's1', openResults: current })[0]?.props['alternatives'],
    ).toBeUndefined();
  });

  it('gives every card the saving state and the focus target', () => {
    const focus = { stepId: 's2', control: 'step' as const };
    for (const c of cards({ saving: true, focus })) {
      expect(c.props['saving']).toBe(true);
      expect(c.props['focus']).toBe(focus);
    }
  });

  it('moves focus to the steps heading right after a parse', () => {
    const [heading] = findAll(list({ justParsed: true }), 'h2');
    expect(heading?.props['tabIndex']).toBe(-1);
    expect(typeof heading?.props['ref']).toBe('function');
    const [quiet] = findAll(list(), 'h2');
    expect(quiet?.props['ref']).toBeUndefined();
  });

  it('leaves the title, its flag and the save status to the top bar (one status line)', () => {
    const out = html({ draft: { ...draft, titleFlagged: true }, saving: true });
    expect(out).not.toContain('role="status"');
    expect(out).not.toContain('<bdi>Ochtend</bdi>');
    expect(out).not.toContain(msg('routines.steps.titleFlagged'));
    expect(out).not.toContain(msg('routines.steps.saving'));
  });

  it('puts "Add a step" and then the closed "Change with a sentence" under the cards', () => {
    const out = html({ instruction: <p data-panel="" /> });
    const add = out.indexOf(msg('routines.steps.add'));
    const change = out.indexOf(msg('routines.instruction.title'));
    expect(out.indexOf('</ol>')).toBeLessThan(add);
    expect(add).toBeLessThan(change);
    expect(out).toMatch(
      new RegExp(`<button[^>]*aria-expanded="false"[^>]*>${re(msg('routines.instruction.title'))}`),
    );
    // Mounted but hidden, so a typed sentence survives a close.
    expect(out).toMatch(
      /<div[^>]*data-state="closed"[^>]*class="data-\[state=closed\]:hidden"[^>]*><p data-panel=""/,
    );
  });

  it('keeps "Change with a sentence" open while a proposal is pending', () => {
    const out = html({ instruction: <p data-panel="" />, instructionPinned: true });
    expect(out).toContain('data-panel=""');
    expect(out).toMatch(
      new RegExp(`<button[^>]*aria-expanded="true"[^>]*>${re(msg('routines.instruction.title'))}`),
    );
  });

  it('shows the photo picker, not the symbol picker, for a photo target (S-26)', () => {
    const out = render(ready({ draft, picker: { kind: 'photo', stepId: 's1' } }));
    expect(out).toContain('class="photo-picker ');
    expect(out).not.toContain('class="symbol-picker ');
    const symbols = render(ready({ draft, picker: { kind: 'swap', stepId: 's1' } }));
    expect(symbols).toContain('class="symbol-picker ');
    expect(symbols).not.toContain('class="photo-picker ');
  });

  it('opens the picker for a new step from "Add a step", not while saving', () => {
    const onOpenPicker = vi.fn();
    click(addButton({ actions: actions({ onOpenPicker }) }));
    expect(onOpenPicker).toHaveBeenCalledWith({ kind: 'add' });
    const saving = addButton({ saving: true, actions: actions({ onOpenPicker }) });
    expect(saving?.props['aria-disabled']).toBe(true);
    click(saving);
    expect(onOpenPicker).toHaveBeenCalledTimes(1);
  });

  it('gives focus back to "Add a step" after its picker closed', () => {
    expect(typeof addButton({ focus: { stepId: '', control: 'add' } })?.props['ref']).toBe(
      'function',
    );
    expect(addButton()?.props['ref']).toBeUndefined();
  });

  it.each([
    ['conflict', 'routines.edit.error.conflict'],
    ['last-step', 'routines.edit.error.lastStep'],
    ['too-many-steps', 'routines.edit.error.tooManySteps'],
    ['symbol-not-for-concept', 'routines.edit.error.symbolNotForConcept'],
    ['symbol-not-enabled', 'routines.edit.error.symbolNotEnabled'],
    ['invalid-index', 'routines.edit.error.invalidIndex'],
    ['step-not-found', 'routines.edit.error.stepNotFound'],
    ['invalid', 'routines.edit.error.invalid'],
    ['not-found', 'routines.edit.error.notFound'],
    ['failed', 'routines.edit.error.failed'],
  ] as const)('shows the save error %s as an alert', (saveError, id) => {
    expect(html({ saveError })).toContain(`<p role="alert">${msg(id)}</p>`);
  });
});

describe('RoutineEditorView: the symbol picker (S-23 criterion 1)', () => {
  it('shows the picker dialog only when it is open', () => {
    expect(render(ready({ draft }))).not.toContain('<dialog');
    expect(render(ready({ draft, picker: { kind: 'swap', stepId: 's2' } }))).toContain('<dialog');
  });
});

describe('submit while busy (review nit)', () => {
  it('marks the submit button aria-disabled while busy and keeps it focusable', () => {
    const submitButton = (html: string) => /<button[^>]*type="submit"[^>]*>/.exec(html)?.[0];
    const busy = submitButton(render(ready({ busy: true })));
    expect(busy).toContain('aria-disabled="true"');
    expect(busy).not.toContain('disabled=""');
    expect(submitButton(render(ready()))).toContain('aria-disabled="false"');
  });
});

describe('the parse-failed message tells how to write the steps (review nit)', () => {
  it('gives the comma hint in Dutch and English, and the empty-steps message is gone', () => {
    expect(msg('routines.error.parseFailed')).toContain("komma's");
    expect(getMessages('en')['routines.error.parseFailed']).toContain('commas');
    expect(Object.hasOwn(nl, 'routines.steps.empty')).toBe(false);
  });
});

describe('editor state: draft transitions', () => {
  const parsed = ready({ draft, justParsed: true, error: 'failed', saveError: 'failed' });

  it('a new request clears the focus marker, so focus moves again after the next parse', () => {
    const busy = startDraft(parsed, 'c-lukas');
    expect(busy).toMatchObject({ status: 'ready', busy: true, childId: 'c-lukas' });
    expect(busy.status === 'ready' && busy.justParsed).toBeFalsy();
    const again = draftArrived(busy, { draft });
    expect(again).toMatchObject({ busy: false, justParsed: true, draft });
  });

  it('a new request takes the old errors off the screen', () => {
    const busy = startDraft(parsed, 'c-lukas');
    expect(busy.status === 'ready' && busy.error).toBeFalsy();
    expect(busy.status === 'ready' && busy.saveError).toBeFalsy();
  });

  it('a failed request keeps the steps on screen and shows the error', () => {
    const next = draftArrived(startDraft(parsed, 'c-lukas'), { error: 'unavailable' });
    expect(next).toMatchObject({ busy: false, error: 'unavailable', draft });
  });

  it('starts with the child from the address when the parent has it', () => {
    expect(editorStateAfterChildren([lukas, mila], 'c-mila')).toMatchObject({
      status: 'ready',
      childId: 'c-mila',
    });
    expect(editorStateAfterChildren([lukas, mila], 'unknown')).toMatchObject({
      childId: 'c-lukas',
    });
    expect(editorStateAfterChildren([], undefined)).toEqual({ status: 'no-children' });
    expect(editorStateAfterChildren('login-required', undefined)).toEqual({
      status: 'login-required',
    });
  });

  it.each([
    ['nl-BE', '07:30', /^07:30$/],
    ['nl-BE', '00:00', /^00:00$/],
    ['en-US', '19:05', /^7:05\sPM$/],
  ])('formats %s time %s in the locale style (CLDR short time)', (locale, time, expected) => {
    expect(formatStepTime(time, locale)).toMatch(expected);
  });
});

describe('the address follows the stored routine (D-2: reload keeps the routine)', () => {
  it('points at the saved routine once the draft is stored, so a reload opens it', () => {
    const stored = draftArrived(startDraft(ready(), 'c-lukas'), { draft });
    expect(editorAddress(stored)).toBe('/routines/r1?child=c-lukas');
  });

  it('keeps the same address for later versions: a reload opens the latest one', () => {
    expect(editorAddress(ready({ draft: { ...draft, version: 3 }, justSaved: true }))).toBe(
      '/routines/r1?child=c-lukas',
    );
  });

  it('leaves the address alone while nothing is stored, or after a failed draft', () => {
    expect(editorAddress({ status: 'loading' })).toBeUndefined();
    expect(editorAddress(ready())).toBeUndefined();
    expect(editorAddress(startDraft(ready(), 'c-lukas'))).toBeUndefined();
    expect(
      editorAddress(draftArrived(startDraft(ready(), 'c-lukas'), { error: 'unavailable' })),
    ).toBeUndefined();
  });

  it('encodes the IDs', () => {
    expect(editorAddress(ready({ childId: 'a&b', draft: { ...draft, id: 'r/1' } }))).toBe(
      '/routines/r%2F1?child=a%26b',
    );
    expect(newRoutineAddress('a&b')).toBe('/?child=a%26b');
  });
});

describe('layout (PLT-03): phone first, two columns on wide screens', () => {
  const css = readFileSync(new URL('./routine-editor.css', import.meta.url), 'utf8');

  it('uses logical properties only, so right-to-left stays possible', () => {
    expect(css).not.toMatch(/(^|[\s;{])(margin|padding|border)-(left|right|top|bottom)\s*:/m);
    expect(css).not.toMatch(/(^|[\s;{])(left|right|width|height)\s*:/m);
    expect(css).not.toMatch(/text-align\s*:\s*(left|right)/);
  });

  it('switches to two columns from a wide screen on', () => {
    expect(css).toMatch(/@media \(min-width: 60rem\)/);
    expect(css).toMatch(/grid-template-columns/);
  });

  it('gives buttons a target of at least 48 by 48 CSS pixels', () => {
    expect(css).toMatch(/min-block-size: 3rem/);
    expect(css).toMatch(/min-inline-size: 3rem/);
  });

  it('shows a visible focus ring', () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline: 3px solid/);
  });

  it('hides text visually only, so screen readers still read it', () => {
    expect(css).toMatch(/\.visually-hidden\s*\{[^}]*clip-path: inset\(50%\)/);
  });

  it('puts the layout picker and the preview side by side on wide screens (S-24)', () => {
    expect(css).toMatch(/\.routine-editor-print\s*\{[^}]*display: grid/);
    expect(css).toMatch(/\.preview-pages img\s*\{[^}]*max-inline-size: 100%/);
  });
});

describe('RoutineEditorView: layout picker and preview (S-24)', () => {
  const layout = {
    template: 'vertical-strip' as const,
    paper: { size: 'A4' as const, orientation: 'portrait' as const },
    options: {},
  };
  const withLayout = { ...draft, layout };

  it('shows the layout picker and the print preview below the steps', () => {
    const html = render(ready({ draft: withLayout }));
    expect(html).toContain('aria-labelledby="layout-title"');
    expect(html).toContain('aria-labelledby="preview-title"');
    expect(html.indexOf('routine-steps')).toBeLessThan(html.indexOf('layout-title'));
  });

  it('shows neither without a draft, nor for a layout the picker cannot read', () => {
    expect(render(ready())).not.toContain('layout-title');
    const html = render(ready({ draft }));
    expect(html).not.toContain('layout-title');
    expect(html).not.toContain('preview-title');
  });

  it('saves a layout choice as a set-layout edit', () => {
    const onEdit = vi.fn();
    const tree = RoutineEditorView({ ...handlers, onEdit, state: ready({ draft: withLayout }) });
    const picker = findAll(tree, LayoutPicker as unknown as string)[0];
    const next = { ...layout, template: 'now-next' as const };
    (picker?.props['onChange'] as (l: unknown) => void)(next);
    expect(onEdit).toHaveBeenCalledWith({ op: 'set-layout', layout: next });
    expect(picker?.props['locale']).toBe('nl-BE');
  });

  it('passes the saving state on, so the picker shows it is busy while one saves', () => {
    const tree = RoutineEditorView({
      ...handlers,
      state: ready({ draft: withLayout, saving: true }),
    });
    expect(findAll(tree, LayoutPicker as unknown as string)[0]?.props['saving']).toBe(true);
  });

  it("passes the open card's search results on to the step list", () => {
    const openResults = [
      { conceptId: 'c.a', category: 'd', symbol: set('a'), name: 'a', imageUrl: null },
    ];
    const tree = RoutineEditorView({
      ...handlers,
      state: ready({ draft: withLayout, openStepId: 's1' }),
      openResults,
    });
    expect(findAll(tree, StepList as unknown as string)[0]?.props['openResults']).toBe(openResults);
  });

  it('shows a failed layout save at the picker, not in the step list', () => {
    const failed = ready({ draft: withLayout, saveError: 'failed', lastEditOp: 'set-layout' });
    const tree = RoutineEditorView({ ...handlers, state: failed });
    expect(findAll(tree, LayoutPicker as unknown as string)[0]?.props['saveError']).toBe('failed');
    expect(findAll(tree, StepList as unknown as string)[0]?.props['saveError']).toBeUndefined();
    const stepFailed = ready({ draft: withLayout, saveError: 'failed', lastEditOp: 'rename' });
    const other = RoutineEditorView({ ...handlers, state: stepFailed });
    expect(
      findAll(other, LayoutPicker as unknown as string)[0]?.props['saveError'],
    ).toBeUndefined();
    expect(findAll(other, StepList as unknown as string)[0]?.props['saveError']).toBe('failed');
  });

  it('shows the preview state it is given', () => {
    const tree = RoutineEditorView({
      ...handlers,
      state: ready({ draft: withLayout }),
      preview: { status: 'loading', version: 1 },
    });
    expect(findAll(tree, PreviewPanel as unknown as string)[0]?.props['state']).toEqual({
      status: 'loading',
      version: 1,
    });
  });

  it('waits 500 ms after the last stored version before asking for the preview', () => {
    expect(PREVIEW_DEBOUNCE_MS).toBe(500);
  });
});

describe('RoutineEditorView: export PDF (S-25)', () => {
  const withLayout = {
    ...draft,
    layout: {
      template: 'vertical-strip' as const,
      paper: { size: 'A4' as const, orientation: 'portrait' as const },
      options: {},
    },
  };

  it('shows the export panel with its hint after the preview', () => {
    const html = render(ready({ draft: withLayout }));
    expect(html).toContain('aria-labelledby="export-title"');
    expect(html.indexOf('preview-title')).toBeLessThan(html.indexOf('export-title'));
    expect(render(ready({ draft }))).not.toContain('export-title');
  });

  it('passes the export state and the handler on, marked while a save runs', () => {
    const onExport = vi.fn();
    const tree = RoutineEditorView({
      ...handlers,
      onExport,
      state: ready({ draft: withLayout, saving: true }),
      exportState: { status: 'done', savedOnDevice: true },
    });
    const panel = findAll(tree, ExportPanel as unknown as string)[0];
    expect(panel?.props['state']).toEqual({ status: 'done', savedOnDevice: true });
    expect(panel?.props['disabled']).toBe(true);
    (panel?.props['onExport'] as () => void)();
    expect(onExport).toHaveBeenCalledOnce();
  });
});

describe('routineBarInfo: the routine in the top bar (design 6.2)', () => {
  it('is empty without cards', () => {
    expect(routineBarInfo(ready())).toBeUndefined();
    expect(routineBarInfo({ status: 'loading' })).toBeUndefined();
  });

  it('names the child and the routine, with the title flag', () => {
    expect(routineBarInfo(ready({ draft: { ...draft, titleFlagged: true } }))).toEqual({
      routineId: draft.id,
      nickname: 'Lukas',
      title: 'Ochtend',
      titleFlagged: true,
      save: 'idle',
    });
  });

  it.each([
    [{ saving: true }, 'saving'],
    [{ justSaved: true }, 'saved'],
    [{}, 'idle'],
  ] as const)('the save state for %j is %s', (over, save) => {
    expect(routineBarInfo(ready({ draft, ...over }))?.save).toBe(save);
  });
});
