import { getMessages } from '@picto/i18n';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { I18nProvider } from '../../I18nProvider';
import { PictoChoices } from './PictoChoices';
import { StepCard } from './StepCard';
import type { StepActions } from './StepList';
import { symbolKey, type Draft } from './routines-api';

const nl = getMessages('nl-BE');
const msg = (id: keyof typeof nl) => nl[id];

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

const noop = () => {};
const actions = (over: Partial<StepActions> = {}): StepActions => ({
  onEdit: noop,
  onOpenPicker: noop,
  onOpenCard: noop,
  onCloseCard: noop,
  ...over,
});

type Props = Parameters<typeof StepCard>[0];
const props = (over: Partial<Props> = {}): Props => ({
  draft,
  step: draft.steps[0]!,
  index: 0,
  last: draft.steps.length - 1,
  open: false,
  saving: false,
  actions: actions(),
  ...over,
});
const card = (over: Partial<Props> = {}) => StepCard(props(over));
const html = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(<I18nProvider>{card(over)}</I18nProvider>);

type El = ReactElement<Record<string, unknown>>;
/** Every element of `type` in a rendered tree: a host tag or a component. */
function findAll(node: ReactNode, type: unknown): El[] {
  if (Array.isArray(node)) return (node as ReactNode[]).flatMap((n) => findAll(n, type));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const own = node.type === type ? [node] : [];
  return [...own, ...findAll(node.props['children'] as ReactNode, type)];
}
/** The message ids shown in a subtree (the `id` of each FormattedMessage). */
function messageIds(node: ReactNode): string[] {
  if (Array.isArray(node)) return (node as ReactNode[]).flatMap(messageIds);
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const id = node.props['id'];
  const own = typeof id === 'string' && id.includes('.') ? [id] : [];
  return [...own, ...messageIds(node.props['children'] as ReactNode)];
}
/** Every button: plain `<button>` and the kit's Button. */
const buttons = (node: ReactNode): El[] => [...findAll(node, 'button'), ...findAll(node, Button)];
/** The button whose content shows the message `id`. */
const byMessage = (node: ReactNode, id: string): El | undefined =>
  buttons(node).find((b) => messageIds(b).includes(id));
const click = (el: El | undefined) => (el?.props['onClick'] as () => void)();
/** The card's header: the button that opens and closes it. */
const header = (node: ReactNode) => buttons(node).find((b) => 'aria-expanded' in b.props);

describe('StepCard closed', () => {
  it('is one button named "<label> wijzigen", collapsed, with no edit fields', () => {
    const out = html();
    const all = buttons(card());
    expect(all).toHaveLength(1);
    expect(all[0]?.props['aria-expanded']).toBe(false);
    expect(all[0]?.props['aria-controls']).toBeUndefined();
    const nameId = all[0]?.props['aria-labelledby'] as string;
    expect(out).toContain(`id="${nameId}"`);
    expect(out).toMatch(new RegExp(`id="${nameId}"[^>]*><bdi>Opstaan</bdi> wijzigen</span>`));
    expect(out).not.toContain('step-s1-label');
    expect(out).not.toContain('type="time"');
  });

  it('shows the picto on white, the label in <bdi> and the time in the locale format', () => {
    const out = html();
    expect(out).toContain('<img src="https://symbols.example/up.svg" alt=""');
    expect(out).toContain('>Opstaan</bdi>');
    expect(out).toMatch(/<time id="step-s1-time-text" dateTime="07:00">07:00<\/time>/);
  });

  it('shows the symbol name when the picto has no image, its ID without display data', () => {
    const noImage: Draft = {
      ...draft,
      symbols: { [symbolKey(set('up'))]: { name: 'opstaan', imageUrl: null } },
    };
    expect(html({ draft: noImage })).toContain('opstaan');
    expect(html({ draft: { ...draft, symbols: {} } })).toMatch(/>up</);
  });

  it('opens from its button', () => {
    const onOpenCard = vi.fn();
    click(header(card({ actions: actions({ onOpenCard }) })));
    expect(onOpenCard).toHaveBeenCalledWith('s1');
  });

  it('opens even while an edit is saving', () => {
    const onOpenCard = vi.fn();
    click(header(card({ saving: true, actions: actions({ onOpenCard }) })));
    expect(onOpenCard).toHaveBeenCalledWith('s1');
  });

  it('adds the flagged line to the button description, so moving between buttons reads it', () => {
    const flagged = card({ step: draft.steps[1]!, index: 1 });
    const describedBy = (header(flagged)?.props['aria-describedby'] as string).split(' ');
    expect(describedBy).toContain('step-s2-flagged');
    expect(html({ step: draft.steps[1]!, index: 1 })).toContain('id="step-s2-flagged"');
    const plain = (header(card())?.props['aria-describedby'] as string).split(' ');
    expect(plain).not.toContain('step-s1-flagged');
  });

  it('shows a flagged step with a small amber line under the button', () => {
    const flagged = html({ step: draft.steps[1]!, index: 1 });
    expect(flagged).toContain(msg('routines.steps.flagged'));
    expect(flagged).toMatch(/class="[^"]*text-unsure-ink[^"]*"[^>]*>Kijk dit label na\./);
    expect(html()).not.toContain(msg('routines.steps.flagged'));
  });

  it('puts the handle beside the button, never inside it', () => {
    const handle = <span data-testid="handle" />;
    const tree = card({ handle });
    expect(findAll(header(tree), 'span').some((s) => s.props['data-testid'] === 'handle')).toBe(
      false,
    );
    expect(html({ handle })).toContain('data-testid="handle"');
  });

  it('names its picto for screen readers next to the time, in a hidden text', () => {
    expect(header(card())?.props['aria-describedby']).toBe('step-s1-time-text step-s1-picto');
    expect(html()).toMatch(/<span id="step-s1-picto" class="sr-only">opstaan<\/span>/);
    const unsure = { step: draft.steps[1]!, index: 1 };
    expect(header(card(unsure))?.props['aria-describedby']).toBe('step-s2-picto step-s2-flagged');
    expect(html(unsure)).toMatch(
      new RegExp(`<span id="step-s2-picto" class="sr-only">${msg('routines.steps.noPicture')}<`),
    );
  });
});

describe('StepCard unsure (an unresolved step with 3 candidates)', () => {
  const unsure = (over: Partial<Props> = {}) => card({ step: draft.steps[1]!, index: 1, ...over });
  const unsureHtml = (over: Partial<Props> = {}) =>
    html({ step: draft.steps[1]!, index: 1, ...over });
  const choicesOf = (tree: ReactNode) => findAll(tree, PictoChoices)[0];

  it('is a soft amber card asking "Welke is ‘<label>’?" with the 3 candidates as buttons', () => {
    const out = unsureHtml();
    expect(out).toMatch(/<li class="[^"]*bg-unsure-soft/);
    expect(html()).not.toContain('bg-unsure-soft');
    expect(out).toMatch(/<legend[^>]*text-unsure-ink[^>]*>Welke is ‘<bdi>Piano oefenen<\/bdi>’\?/);
    const choices = choicesOf(unsure())?.props['choices'] as { key: string; name: string }[];
    expect(choices.map((c) => c.name)).toEqual(['wachten', 'rusten', 'spelen']);
    expect(choices.map((c) => c.key)).toEqual(
      ['wait', 'rest', 'play'].map((id) => symbolKey(set(id))),
    );
    expect(out.match(/<button type="button"[^>]*data-slot="picto-choice"/g)).toHaveLength(3);
    expect(findAll(header(unsure()), PictoChoices)).toHaveLength(0);
    expect(choicesOf(unsure())?.props['tone']).toBe('unsure');
    // No teal hover tint over the amber card.
    expect(out).not.toContain('has-[button:hover]:bg-accent-soft');
    expect(html()).toContain('has-[button:hover]:bg-accent-soft');
  });

  it('sends the existing swap for the chosen candidate', () => {
    const onEdit = vi.fn();
    const choose = choicesOf(unsure({ actions: actions({ onEdit }) }))?.props['onChoose'] as (
      key: string,
    ) => void;
    choose(symbolKey(set('rest')));
    choose('unknown');
    expect(onEdit.mock.calls).toEqual([
      [{ op: 'swap', stepId: 's2', conceptId: 'daily.rest', symbol: set('rest') }],
    ]);
  });

  it('does nothing while saving', () => {
    const onEdit = vi.fn();
    const choices = choicesOf(unsure({ saving: true, actions: actions({ onEdit }) }));
    expect(choices?.props['saving']).toBe(true);
    (choices?.props['onChoose'] as (key: string) => void)(symbolKey(set('rest')));
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('keeps the question open too, on a white panel, without the other pictos', () => {
    const tree = unsure({ open: true, alternatives: <p data-testid="alternatives" /> });
    expect(choicesOf(tree)).toBeDefined();
    const out = unsureHtml({ open: true, alternatives: <p data-testid="alternatives" /> });
    expect(out).not.toContain('data-testid="alternatives"');
    expect(out).toMatch(/id="step-s2-panel" class="[^"]*bg-surface/);
    expect(out).toContain(msg('cards.more'));
  });

  it('is a normal card once resolved, or without candidates', () => {
    const resolved = { ...draft.steps[1]!, symbol: { kind: 'set' as const, ...set('rest') } };
    expect(html({ step: resolved, index: 1 })).not.toContain('bg-unsure-soft');
    expect(findAll(card({ step: resolved, index: 1 }), PictoChoices)).toHaveLength(0);
    const none = { ...draft.steps[1]!, candidates: [] };
    expect(html({ step: none, index: 1 })).not.toContain('bg-unsure-soft');
  });
});

describe('StepCard open', () => {
  const open = (over: Partial<Props> = {}) => card({ open: true, ...over });
  const openHtml = (over: Partial<Props> = {}) => html({ open: true, ...over });

  it('keeps its button as the header, expanded and controlling the panel', () => {
    const tree = open();
    const head = header(tree);
    expect(head?.props['aria-expanded']).toBe(true);
    const panelId = head?.props['aria-controls'] as string;
    expect(openHtml()).toContain(`id="${panelId}"`);
  });

  it('closes from its header', () => {
    const onCloseCard = vi.fn();
    const onOpenCard = vi.fn();
    click(header(open({ actions: actions({ onCloseCard, onOpenCard }) })));
    expect(onCloseCard).toHaveBeenCalledTimes(1);
    expect(onOpenCard).not.toHaveBeenCalled();
  });

  it('shows the current picto highlighted, named "Huidige prent"', () => {
    const out = openHtml();
    expect(out).toContain(msg('cards.current'));
    expect(out).toMatch(/ring-2 ring-accent/);
  });

  it('shows a photo step with its signed photo and the words "own photo" (S-26)', () => {
    const photoId = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
    const url = `/v1/photo-files/${photoId}?e=1&s=x`;
    const step = { ...draft.steps[0]!, symbol: { kind: 'photo' as const, photoId } };
    const withPhoto: Draft = { ...draft, steps: [step], photos: { [photoId]: url } };
    const out = openHtml({ draft: withPhoto, step, last: 0 });
    expect(out).toContain(`src="/v1/photo-files/${photoId}?e=1&amp;s=x" alt=""`);
    expect(out).toContain(msg('routines.steps.ownPhoto'));
    const noUrl = openHtml({ draft: { ...withPhoto, photos: {} }, step, last: 0 });
    expect(noUrl).not.toContain('<img');
    expect(noUrl).toContain(msg('routines.steps.ownPhoto'));
  });

  it('opens the symbol picker from "Meer…"', () => {
    const onOpenPicker = vi.fn();
    click(byMessage(open({ actions: actions({ onOpenPicker }) }), 'cards.more'));
    expect(onOpenPicker).toHaveBeenCalledWith({ kind: 'swap', stepId: 's1' });
  });

  it('describes "Meer…" as more pictures for the label, for screen readers', () => {
    const more = byMessage(open(), 'cards.more');
    const describedBy = more?.props['aria-describedby'] as string;
    expect(describedBy).toBe('step-s1-more');
    const out = openHtml();
    expect(out).toMatch(
      new RegExp(
        `id="${describedBy}"[^>]*>${msg('cards.moreDescription').replace('{label}', '<bdi>Opstaan</bdi>')}`,
      ),
    );
  });

  it('fills the alternatives slot between the current picto and "Meer…"', () => {
    const out = openHtml({ alternatives: <p data-testid="alternatives" /> });
    const at = out.indexOf('data-testid="alternatives"');
    expect(at).toBeGreaterThan(out.indexOf(msg('cards.current')));
    expect(at).toBeLessThan(out.indexOf(msg('cards.more')));
  });

  it('shows the label field with its value, at most 80 characters, without autofocus', () => {
    const out = openHtml();
    expect(out).toContain(`for="step-s1-label"`);
    expect(out).toMatch(/<input[^>]*id="step-s1-label"[^>]*maxLength="80"[^>]*required=""/);
    expect(out).toContain('value="Opstaan"');
    for (const input of findAll(open(), 'input')) expect(input.props['ref']).toBeUndefined();
    expect(out).not.toContain('autofocus');
  });

  const submitForm = (form: El | undefined, value: string) =>
    (form?.props['onSubmit'] as (e: unknown) => void)({
      preventDefault: noop,
      currentTarget: { elements: { namedItem: () => ({ value }) } },
    });
  const forms = (tree: ReactNode) => findAll(tree, 'form');

  it('renames NFC and trimmed; nothing changed or blank sends nothing', () => {
    const onEdit = vi.fn();
    const [labelForm] = forms(open({ actions: actions({ onEdit }) }));
    submitForm(labelForm, '  Café ');
    submitForm(labelForm, 'Opstaan');
    submitForm(labelForm, '   ');
    expect(onEdit.mock.calls).toEqual([[{ op: 'rename', stepId: 's1', label: 'Café' }]]);
  });

  it('sets a time with the time field and clears it with "Geen tijd"', () => {
    const onEdit = vi.fn();
    const out = openHtml();
    expect(out).toMatch(/<input[^>]*type="time"[^>]*id="step-s1-time"/);
    expect(out).toContain('value="07:00"');
    const tree = open({ actions: actions({ onEdit }) });
    const [, timeForm] = forms(tree);
    submitForm(timeForm, '07:15');
    submitForm(timeForm, '07:00');
    submitForm(timeForm, '');
    click(byMessage(tree, 'routines.steps.clearTime'));
    expect(onEdit.mock.calls).toEqual([
      [{ op: 'set-time', stepId: 's1', time: '07:15' }],
      [{ op: 'set-time', stepId: 's1', time: null }],
    ]);
  });

  it('saves the name and the time when the field is left; no "Bewaren" per field', () => {
    const out = openHtml();
    expect(out).toMatch(/<label(?=[^>]*id="step-s1-label-caption")(?=[^>]*for="step-s1-label")/);
    expect(out).toMatch(/<label(?=[^>]*id="step-s1-time-caption")(?=[^>]*for="step-s1-time")/);
    const tree = open();
    expect(buttons(tree).filter((b) => messageIds(b).includes('routines.steps.save'))).toEqual([]);
    const onEdit = vi.fn();
    const [label, time] = findAll(open({ actions: actions({ onEdit }) }), Input);
    const leave = (input: El | undefined, value: string, discard?: string) =>
      (input?.props['onBlur'] as (e: unknown) => void)({
        currentTarget: { value, dataset: { discard } },
      });
    leave(label, ' Uit bed ');
    leave(label, 'Opstaan');
    leave(time, '07:30');
    leave(time, '');
    // Escape marks the fields: leaving them then saves nothing.
    leave(label, 'Weg', 'true');
    expect(onEdit.mock.calls).toEqual([
      [{ op: 'rename', stepId: 's1', label: 'Uit bed' }],
      [{ op: 'set-time', stepId: 's1', time: '07:30' }],
    ]);
  });

  it('never saves a name with an emoji, and has a hint for it', () => {
    const onEdit = vi.fn();
    const tree = open({ actions: actions({ onEdit }) });
    const [labelForm] = forms(tree);
    submitForm(labelForm, 'Ontbijt 🥣');
    (findAll(tree, Input)[0]?.props['onBlur'] as (e: unknown) => void)({
      currentTarget: { value: 'Zwemmen 🏊', dataset: {} },
    });
    expect(onEdit).not.toHaveBeenCalled();
    expect(openHtml()).toMatch(/<p id="step-s1-label-hint" hidden=""[^>]*>Emoji/);
  });

  it('moves the step up or down', () => {
    const onEdit = vi.fn();
    click(byMessage(open({ actions: actions({ onEdit }) }), 'routines.steps.moveDown'));
    click(
      byMessage(
        open({ step: draft.steps[1]!, index: 1, actions: actions({ onEdit }) }),
        'routines.steps.moveUp',
      ),
    );
    expect(onEdit.mock.calls).toEqual([
      [{ op: 'move', stepId: 's1', toIndex: 1 }],
      [{ op: 'move', stepId: 's2', toIndex: 0 }],
    ]);
  });

  it('keeps Up on the first and Down on the last aria-disabled, focusable and inert', () => {
    const onEdit = vi.fn();
    const up = byMessage(open({ actions: actions({ onEdit }) }), 'routines.steps.moveUp');
    const down = byMessage(
      open({ step: draft.steps[1]!, index: 1, actions: actions({ onEdit }) }),
      'routines.steps.moveDown',
    );
    expect(up?.props['aria-disabled']).toBe(true);
    expect(down?.props['aria-disabled']).toBe(true);
    expect(up?.props['disabled']).toBeUndefined();
    click(up);
    click(down);
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('removes the step, but never the only one', () => {
    const onEdit = vi.fn();
    const remove = byMessage(open({ actions: actions({ onEdit }) }), 'routines.steps.remove');
    expect(remove?.props['variant']).toBe('danger');
    // Red text on a red tint when hovered, never on the teal soft background.
    expect(remove?.props['className']).toContain('hover:bg-danger/10');
    expect(remove?.props['className']).not.toContain('accent');
    click(remove);
    expect(onEdit).toHaveBeenCalledWith({ op: 'remove', stepId: 's1' });
    const only = byMessage(
      open({ last: 0, actions: actions({ onEdit }) }),
      'routines.steps.remove',
    );
    expect(only?.props['aria-disabled']).toBe(true);
    click(only);
    expect(onEdit).toHaveBeenCalledTimes(1);
  });

  it('has "Meer opties" closed by default', () => {
    const out = openHtml();
    expect(out).toMatch(/<button[^>]*aria-expanded="false"[^>]*>Meer opties/);
    expect(out).not.toContain(msg('routines.steps.doneBox'));
  });

  it('holds own photo, done box and location copy under "Meer opties"', () => {
    const onEdit = vi.fn();
    const onOpenPicker = vi.fn();
    const tree = open({ actions: actions({ onEdit, onOpenPicker }) });
    click(byMessage(tree, 'routines.steps.usePhoto'));
    expect(onOpenPicker).toHaveBeenCalledWith({ kind: 'photo', stepId: 's1' });
    const [doneBox, locationCopy] = findAll(tree, 'input').filter(
      (i) => i.props['type'] === 'checkbox',
    );
    expect(doneBox?.props['checked']).toBe(true);
    expect(locationCopy?.props['checked']).toBe(false);
    (doneBox?.props['onChange'] as () => void)();
    (locationCopy?.props['onChange'] as () => void)();
    expect(onEdit.mock.calls).toEqual([
      [{ op: 'set-done-box', stepId: 's1', value: false }],
      [{ op: 'set-location-copy', stepId: 's1', value: true }],
    ]);
  });

  it('closes with "Sluiten" and with Escape anywhere inside it', () => {
    const onCloseCard = vi.fn();
    const tree = open({ actions: actions({ onCloseCard }) });
    click(byMessage(tree, 'cards.done'));
    const keyDown = (tree as El).props['onKeyDown'] as (e: unknown) => void;
    const preventDefault = vi.fn();
    const field = { dataset: {} as Record<string, string> };
    keyDown({
      key: 'Escape',
      preventDefault,
      currentTarget: { querySelectorAll: () => [field], closest: () => null },
    });
    expect(field.dataset['discard']).toBe('true');
    keyDown({ key: 'Enter', preventDefault });
    expect(onCloseCard).toHaveBeenCalledTimes(2);
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });

  it('moves focus to its button itself before closing (an equal focus target does not)', () => {
    const order: string[] = [];
    const focus = vi.fn(() => order.push('focus'));
    const querySelector = vi.fn(() => ({ focus }));
    const from = { closest: (selector: string) => (selector === 'li' ? { querySelector } : null) };
    const tree = open({ actions: actions({ onCloseCard: () => order.push('close') }) });
    (byMessage(tree, 'cards.done')?.props['onClick'] as (e: unknown) => void)({
      currentTarget: from,
    });
    ((tree as El).props['onKeyDown'] as (e: unknown) => void)({
      key: 'Escape',
      preventDefault: noop,
      currentTarget: from,
    });
    (header(tree)?.props['onClick'] as (e: unknown) => void)({ currentTarget: from });
    expect(querySelector).toHaveBeenCalledWith('[data-slot="card-button"]');
    expect(order).toEqual(['focus', 'close', 'focus', 'close', 'focus', 'close']);
  });

  it('while saving: every edit control is aria-disabled and inert; open and close still work', () => {
    const onEdit = vi.fn();
    const onOpenPicker = vi.fn();
    const onCloseCard = vi.fn();
    const tree = open({ saving: true, actions: actions({ onEdit, onOpenPicker, onCloseCard }) });
    const live = [
      header(tree),
      byMessage(tree, 'cards.done'),
      byMessage(tree, 'cards.moreOptions'),
    ];
    for (const button of buttons(tree)) {
      if (live.includes(button)) {
        expect(button.props['aria-disabled']).toBeFalsy();
        continue;
      }
      expect(button.props['aria-disabled']).toBe(true);
      (button.props['onClick'] as (() => void) | undefined)?.();
    }
    for (const input of findAll(tree, 'input')) {
      if (input.props['type'] === 'checkbox') {
        expect(input.props['aria-disabled']).toBe(true);
        (input.props['onChange'] as () => void)();
      }
    }
    for (const form of forms(tree)) submitForm(form, 'Anders');
    expect(onEdit).not.toHaveBeenCalled();
    expect(onOpenPicker).not.toHaveBeenCalled();
    click(byMessage(tree, 'cards.done'));
    expect(onCloseCard).toHaveBeenCalledTimes(1);
    for (const input of findAll(tree, Input)) {
      (input.props['onBlur'] as ((e: unknown) => void) | undefined)?.({
        currentTarget: { value: '08:00', dataset: {} },
      });
    }
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('opens with a short transition, none under reduced motion', () => {
    expect(openHtml()).toContain('motion-reduce:transition-none');
  });
});

describe('StepCard focus after an edit', () => {
  const ref = (el: El | undefined) => el?.props['ref'];

  it('moves focus to the header for "step"', () => {
    expect(typeof ref(header(card({ focus: { stepId: 's1', control: 'step' } })))).toBe('function');
    expect(ref(header(card({ focus: { stepId: 's2', control: 'step' } })))).toBeUndefined();
  });

  it('moves focus to Up, Down, "Meer…" and the photo button in the open card', () => {
    const at = (control: 'move-up' | 'move-down' | 'change-picture' | 'use-photo', id: string) =>
      ref(byMessage(card({ open: true, focus: { stepId: 's1', control } }), id));
    expect(typeof at('move-up', 'routines.steps.moveUp')).toBe('function');
    expect(typeof at('move-down', 'routines.steps.moveDown')).toBe('function');
    expect(typeof at('change-picture', 'cards.more')).toBe('function');
    expect(typeof at('use-photo', 'routines.steps.usePhoto')).toBe('function');
    expect(at('move-up', 'routines.steps.moveDown')).toBeUndefined();
  });
});
