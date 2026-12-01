import { CHILD_CONSENT_WORDING_VERSION, getMessages } from '@picto/i18n';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { titleTag } from '../../test-support/titles';
import {
  ChildStartPage,
  ChildStartView,
  stateAfterConsent,
  type ChildStartState,
} from './ChildStartPage';
import type { Child } from './children-api';

const nl = getMessages('nl-BE');

const lukas: Child = {
  id: '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d',
  nickname: 'Lukas',
  ageBand: null,
  consent: { given: false, wordingVersion: CHILD_CONSENT_WORDING_VERSION },
};

const render = (state: ChildStartState) =>
  renderToStaticMarkup(
    <I18nProvider>
      <ChildStartView state={state} onConsent={() => {}} />
    </I18nProvider>,
  );

// The nickname is isolated in <bdi>, so a right-to-left or mixed-direction nickname cannot
// reorder the text around it.
const fill = (message: string | undefined) =>
  (message ?? '').replaceAll('{nickname}', '<bdi>Lukas</bdi>');

describe('ChildStartView: nickname isolation (<bdi>)', () => {
  it.each([
    ['consent', { status: 'consent', child: lukas }],
    ['ready', { status: 'ready', child: lukas }],
  ] as const)('shows the nickname only inside <bdi> on the %s screen', (_label, state) => {
    const html = render(state);
    expect(html).toContain('<bdi>Lukas</bdi>');
    expect(html.replaceAll('<bdi>Lukas</bdi>', '')).not.toContain('Lukas');
  });

  it('keeps a right-to-left nickname inside its own <bdi>', () => {
    const html = render({ status: 'consent', child: { ...lukas, nickname: 'ليلى' } });
    expect(html).toContain('<bdi>ليلى</bdi>');
    expect(html.replaceAll('<bdi>ليلى</bdi>', '')).not.toContain('ليلى');
  });
});

describe('ChildStartView: document title', () => {
  it.each([
    [{ status: 'consent', child: lukas }, 'documentTitle.childConsent'],
    [{ status: 'ready', child: lukas }, 'documentTitle.childReady'],
    [{ status: 'loading' }, 'documentTitle.childStart'],
    [{ status: 'not-found' }, 'documentTitle.childStart'],
    [{ status: 'login-required' }, 'documentTitle.childStart'],
    [{ status: 'error' }, 'documentTitle.childStart'],
  ] as const)('%j has the title %s, without the nickname', (state, id) => {
    const html = render(state);
    expect(html).toContain(titleTag(nl, id));
    expect(html.match(/<title>.*?<\/title>/)?.[0]).not.toContain('Lukas');
  });
});

/** The first element of `type` in a rendered tree (host elements only, no components). */
function findElement(node: ReactNode, type: string): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node as ReactNode[]) {
      const found = findElement(child, type);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return null;
  if (node.type === type) return node;
  return findElement(node.props['children'] as ReactNode, type);
}

describe('ChildStartView: focus after consent', () => {
  it('moves focus to the ready heading (tabindex -1) right after consent is given', () => {
    const tree = ChildStartView({
      state: { status: 'ready', child: lukas, justConsented: true },
      onConsent: () => {},
    });
    const h1 = findElement(tree, 'h1');
    expect(h1?.props['tabIndex']).toBe(-1);
    const ref = h1?.props['ref'];
    expect(typeof ref).toBe('function');
    const focus = vi.fn();
    (ref as (el: { focus: () => void } | null) => void)({ focus });
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('does not steal focus when the page opens on a child that already has consent', () => {
    const tree = ChildStartView({ state: { status: 'ready', child: lukas }, onConsent: () => {} });
    expect(findElement(tree, 'h1')?.props['ref']).toBeUndefined();
  });

  it('renders the ready heading with tabindex="-1"', () => {
    expect(render({ status: 'ready', child: lukas })).toMatch(/<h1 tabindex="-1">/);
  });

  it('marks the ready state after a stored consent as just consented', () => {
    expect(stateAfterConsent(lukas, 'given')).toEqual({
      status: 'ready',
      child: { ...lukas, consent: { ...lukas.consent, given: true } },
      justConsented: true,
    });
    expect(stateAfterConsent(lukas, 'outdated')).toEqual({
      status: 'consent',
      child: lukas,
      error: 'outdated',
    });
    expect(stateAfterConsent(lukas, 'not-found')).toEqual({ status: 'not-found' });
  });
});

describe('ChildStartView: consent screen before the first routine (PRV-02)', () => {
  it('shows the draft wording with its legal-review notice', () => {
    const html = render({ status: 'consent', child: lukas });
    expect(html).toContain(`<h1>${fill(nl['children.consent.title'])}</h1>`);
    expect(html).toContain(nl['children.consent.draftNotice']);
    expect(html).toContain(fill(nl['children.consent.body']));
    expect(html).toContain(fill(nl['children.consent.withdraw']));
  });

  it('needs an explicit tick: an unticked, required checkbox with a label', () => {
    const html = render({ status: 'consent', child: lukas });
    expect(html).toMatch(/<input[^>]*type="checkbox"[^>]*>/);
    const checkbox = html.match(/<input[^>]*type="checkbox"[^>]*>/)?.[0] ?? '';
    expect(checkbox).toContain('required');
    expect(checkbox).not.toContain('checked');
    expect(html).toContain('<label for="child-consent">');
    expect(html).toContain(fill(nl['children.consent.checkbox']));
    expect(html).toContain(nl['children.consent.submit']);
  });

  it.each([
    ['failed', 'children.consent.errorFailed'],
    ['outdated', 'children.consent.outdated'],
  ] as const)('shows the %s error as an alert', (error, id) => {
    const html = render({ status: 'consent', child: lukas, error });
    expect(html).toContain(nl[id]);
    expect(html).toContain('role="alert"');
  });

  it('shows no consent form once consent is given', () => {
    const html = render({ status: 'ready', child: lukas });
    expect(html).toContain(fill(nl['children.ready.title']));
    expect(html).toContain(nl['children.ready.body']);
    expect(html).not.toContain('type="checkbox"');
  });

  it('shows the not-found, login-required, error and loading states', () => {
    expect(render({ status: 'not-found' })).toContain(nl['children.notFound']);
    expect(render({ status: 'login-required' })).toContain('href="/login"');
    expect(render({ status: 'error' })).toContain(nl['children.error']);
    expect(render({ status: 'loading' })).toContain(nl['children.loading']);
  });
});

describe('ChildStartView: on to the routine editor (S-22)', () => {
  it('links the ready screen to the editor for this child, nickname in <bdi>', () => {
    const html = render({ status: 'ready', child: lukas });
    expect(html).toContain(`href="/?child=${lukas.id}"`);
    expect(html).toContain(
      nl['children.ready.makeRoutine']?.replace('{nickname}', '<bdi>Lukas</bdi>'),
    );
  });

  it('links the ready screen to the saved routines of this child (S-29)', () => {
    const html = render({ status: 'ready', child: lukas });
    expect(html).toContain(`href="/children/${lukas.id}/routines"`);
    expect(html).toContain(
      nl['children.ready.savedRoutines']?.replace('{nickname}', '<bdi>Lukas</bdi>'),
    );
  });

  it('links the ready screen to the stored PDFs of this child (issue #68)', () => {
    const html = render({ status: 'ready', child: lukas });
    expect(html).toContain(`href="/children/${lukas.id}/pdfs"`);
    expect(html).toContain(
      nl['children.ready.storedPdfs']
        ?.replace('{nickname}', '<bdi>Lukas</bdi>')
        .replaceAll("'", '&#x27;'),
    );
  });

  it('encodes the child ID in the link', () => {
    const html = render({ status: 'ready', child: { ...lukas, id: 'a&b' } });
    expect(html).toContain('href="/?child=a%26b"');
    expect(html).toContain('href="/children/a%26b/pdfs"');
  });
});

describe('ChildStartPage', () => {
  it('starts in the loading state', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <ChildStartPage childId={lukas.id} fetchImpl={() => new Promise(() => {})} />
      </I18nProvider>,
    );
    expect(html).toContain(nl['children.loading']);
  });
});
