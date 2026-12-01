import { CHILD_CONSENT_WORDING_VERSION, getMessages } from '@picto/i18n';
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import type { Child } from '../children/children-api';
import { ConsentBlock } from '../children/ConsentBlock';
import { TypeScreen } from './TypeScreen';

const nl = getMessages('nl-BE');
const msg = (id: keyof typeof nl) => nl[id];
/** A message as a literal in a regular expression. */
const re = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A message as React's static markup escapes it. */
const html = (text: string) => text.replaceAll("'", '&#x27;');

const child = (id: string, nickname: string): Child => ({
  id,
  nickname,
  ageBand: null,
  consent: { given: true, wordingVersion: CHILD_CONSENT_WORDING_VERSION },
});
const lukas = child('c-lukas', 'Lukas');
const mila = child('c-mila', 'Mila');

type Props = ComponentProps<typeof TypeScreen>;
const props = (over: Partial<Props> = {}): Props => ({
  children: [lukas, mila],
  childId: lukas.id,
  busy: false,
  onSubmit: () => undefined,
  onChildChange: () => undefined,
  onAddChild: () => undefined,
  ...over,
});

const render = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <I18nProvider>
      <TypeScreen {...props(over)} />
    </I18nProvider>,
  );

/** Every host element of `type` in a rendered tree (no components). */
function findAll(node: ReactNode, type: string): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return (node as ReactNode[]).flatMap((n) => findAll(n, type));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  const own = node.type === type ? [node] : [];
  return [...own, ...findAll(node.props['children'] as ReactNode, type)];
}

const submitEvent = (text: string) => {
  const preventDefault = vi.fn();
  return {
    preventDefault,
    event: {
      preventDefault,
      currentTarget: {
        elements: { namedItem: (name: string) => (name === 'text' ? { value: text } : null) },
      },
    },
  };
};

describe('TypeScreen', () => {
  it('asks what is on the plan for the selected child, with the nickname in <bdi>', () => {
    expect(render()).toMatch(
      /<h1[^>]*>Wat staat er op het programma voor <bdi>Lukas<\/bdi>\?<\/h1>/,
    );
    expect(render({ childId: mila.id })).toMatch(/<h1[^>]*>[^<]*<bdi>Mila<\/bdi>\?<\/h1>/);
  });

  it('has a large text box with a (visually hidden) label and the hint', () => {
    const out = render();
    expect(out).toMatch(/<label[^>]*for="routine-text"[^>]*>De routine<\/label>/);
    expect(out).toMatch(/<label[^>]*class="[^"]*sr-only/);
    expect(out).toMatch(/<textarea[^>]*id="routine-text"[^>]*name="text"/);
    // React's static markup keeps the camelCase attribute name; the DOM reads it as maxlength.
    expect(out).toMatch(/<textarea[^>]*maxLength="4000"/);
    expect(out).toMatch(/<textarea[^>]*required=""/);
    expect(out).toMatch(/<textarea[^>]*rows="8"/);
    expect(out).toMatch(/<textarea[^>]*aria-describedby="routine-text-hint"/);
    expect(out).toMatch(/<textarea[^>]*class="[^"]*border-line-strong/);
    expect(out).toMatch(/<textarea[^>]*class="[^"]*text-lg/);
    expect(out).not.toMatch(/<textarea[^>]*readonly/i);
    expect(out).toContain(`<p id="routine-text-hint"`);
    expect(out).toContain(msg('routines.editor.textHint'));
  });

  it('offers short tips under the text box, closed until the parent opens them', () => {
    const out = render();
    expect(out).toMatch(
      /<details(?![^>]*\bopen\b)[^>]*><summary[^>]*>Tips voor een goede routine</,
    );
    for (const id of ['type.tips.item1', 'type.tips.item2', 'type.tips.item3'] as const) {
      expect(out).toContain(`<li>${msg(id)}</li>`);
    }
    expect(out).toContain(msg('type.tips.more'));
  });

  it('has the main button "Kaartjes maken" and no microphone yet', () => {
    const out = render();
    expect(out).toMatch(/<button[^>]*type="submit"[^>]*aria-disabled="false"[^>]*>Kaartjes maken</);
    expect(out).not.toContain(msg('voice.record'));
    expect(out).toMatch(/<form[^>]*aria-busy="false"/);
  });

  it('keeps the text visible and calm while the cards are made', () => {
    const out = render({ busy: true });
    expect(out).toMatch(/<textarea[^>]*readOnly=""/);
    expect(out).toMatch(/<form[^>]*aria-busy="true"/);
    expect(out.match(/role="status"/g)).toHaveLength(1);
    expect(out).toMatch(/<p[^>]*role="status"[^>]*>De kaartjes worden gemaakt…<\/p>/);
    expect(out).toMatch(/<button[^>]*type="submit"[^>]*aria-disabled="true"/);
    expect(out).not.toMatch(/<progress|role="progressbar"/);
  });

  it('keeps one empty status line when not busy, so the busy text is announced', () => {
    const out = render();
    expect(out.match(/role="status"/g)).toHaveLength(1);
    expect(out).not.toContain(msg('routines.editor.busy'));
  });

  it.each([
    ['invalid-text', 'routines.error.invalidText'],
    ['text-not-enabled', 'routines.error.textNotEnabled'],
    ['quota-exceeded', 'routines.error.quotaExceeded'],
    ['parse-failed', 'routines.error.parseFailed'],
    ['unavailable', 'routines.error.unavailable'],
    ['failed', 'routines.error.failed'],
    ['not-found', 'routines.error.notFound'],
    ['login-required', 'routines.editor.loginRequired'],
    ['consent-required', 'routines.error.consentRequired'],
  ] as const)('shows %s as an alert under the text box', (error, id) => {
    const out = render({ error });
    expect(out).toMatch(new RegExp(`<p[^>]*role="alert"[^>]*>${html(msg(id))}</p>`));
    expect(out.indexOf('role="alert"')).toBeGreaterThan(out.indexOf('<textarea'));
  });

  it('does not link away on consent-required (the consent shows inline, Task 4)', () => {
    const out = render({ error: 'consent-required' });
    expect(out).not.toContain('href="/children/');
  });

  it('shows the consent slot between the picker and the heading', () => {
    const out = render({ consent: <p data-testid="consent" /> });
    const picker = out.indexOf('aria-haspopup="menu"');
    const consent = out.indexOf('data-testid="consent"');
    const heading = out.indexOf('<h1');
    expect(picker).toBeGreaterThan(-1);
    expect(consent).toBeGreaterThan(picker);
    expect(heading).toBeGreaterThan(consent);
  });

  describe('a child without consent (Task 4)', () => {
    const noConsent: Child = { ...lukas, consent: { ...lukas.consent, given: false } };
    const consentProps = (over: Partial<Props> = {}) =>
      props({
        children: [noConsent, mila],
        consent: <ConsentBlock child={noConsent} onConsent={() => undefined} />,
        ...over,
      });

    it('shows the consent wording and checkbox, nickname in <bdi>, and blocks "Make cards"', () => {
      const out = renderToStaticMarkup(
        <I18nProvider>
          <TypeScreen {...consentProps()} />
        </I18nProvider>,
      );
      expect(out).toContain(
        msg('children.consent.body').replaceAll('{nickname}', '<bdi>Lukas</bdi>'),
      );
      expect(out).toMatch(/<input[^>]*id="child-consent"[^>]*type="checkbox"/);
      expect(out).toContain(msg('children.consent.submit'));
      expect(out).toMatch(
        /<button[^>]*type="submit"[^>]*aria-disabled="true"[^>]*>Kaartjes maken</,
      );
    });

    it('sends no draft while consent is missing', () => {
      const onSubmit = vi.fn();
      const [form] = findAll(TypeScreen(consentProps({ onSubmit })), 'form');
      const { event, preventDefault } = submitEvent('opstaan');
      (form?.props['onSubmit'] as (e: unknown) => void)(event);
      expect(preventDefault).toHaveBeenCalled();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('blocks "Make cards" on a consent-required error too, until consent is given', () => {
      expect(render({ error: 'consent-required' })).toMatch(
        /<button[^>]*type="submit"[^>]*aria-disabled="true"/,
      );
    });
  });

  describe('adding a child (Task 4)', () => {
    it('shows the add form instead of the picker; the text box stays', () => {
      const out = render({ addChild: <p data-testid="add" /> });
      expect(out).not.toContain('aria-haspopup="menu"');
      expect(out.indexOf('data-testid="add"')).toBeLessThan(out.indexOf('<h1'));
      expect(out).toMatch(/<textarea[^>]*id="routine-text"/);
    });

    it('without children: asks who the routine is for, shows the add form, no text box', () => {
      const out = render({ children: [], childId: '', addChild: <p data-testid="add" /> });
      expect(out).toMatch(new RegExp(`<h1[^>]*>${re(msg('type.headingNoChild'))}</h1>`));
      expect(out.indexOf('data-testid="add"')).toBeGreaterThan(out.indexOf('<h1'));
      expect(out).not.toContain('<textarea');
      expect(out).not.toContain('aria-haspopup="menu"');
    });
  });

  it('submits the selected child and the text', () => {
    const onSubmit = vi.fn();
    const [form] = findAll(TypeScreen(props({ childId: mila.id, onSubmit })), 'form');
    const { event, preventDefault } = submitEvent('opstaan, ontbijt');
    (form?.props['onSubmit'] as (e: unknown) => void)(event);
    expect(preventDefault).toHaveBeenCalled();
    expect(onSubmit).toHaveBeenCalledWith('c-mila', 'opstaan, ontbijt');
  });

  it('does nothing on a submit while busy', () => {
    const onSubmit = vi.fn();
    const [form] = findAll(TypeScreen(props({ busy: true, onSubmit })), 'form');
    const { event, preventDefault } = submitEvent('x');
    (form?.props['onSubmit'] as (e: unknown) => void)(event);
    expect(preventDefault).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
