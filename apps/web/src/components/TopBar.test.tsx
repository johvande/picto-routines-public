import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../I18nProvider';
import type { RoutineBarInfo } from './routine-bar';
import { menuEntries, TopBar } from './TopBar';

const nl = getMessages('nl-BE');

function render(routine?: RoutineBarInfo): string {
  return renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <TopBar session={{ status: 'loading' }} onLogout={() => undefined} routine={routine} />
      </MemoryRouter>
    </I18nProvider>,
  );
}

const routine = (info: Partial<RoutineBarInfo> = {}): RoutineBarInfo => ({
  routineId: 'r1',
  nickname: 'Lukas',
  title: 'Morgenroutine',
  titleFlagged: false,
  save: 'idle',
  ...info,
});

/** The text of the bar's status line, or undefined when there is none. */
const statusText = (html: string) => /<p role="status"[^>]*>(.*?)<\/p>/.exec(html)?.[1];

describe('TopBar', () => {
  it('shows the menu button with an accessible name', () => {
    expect(render()).toMatch(new RegExp(`<button[^>]*aria-label="${nl['topbar.menu']}"`));
  });

  it('shows the child and the routine title, each in <bdi>, when in a routine', () => {
    const html = render(routine());
    expect(html).toContain('<bdi>Lukas</bdi>');
    expect(html).toContain('<bdi>Morgenroutine</bdi>');
    expect(html.indexOf('<bdi>Lukas</bdi>')).toBeLessThan(html.indexOf('<bdi>Morgenroutine</bdi>'));
  });

  it('shows no routine, no status line and no flag outside a routine', () => {
    const html = render();
    expect(html).not.toContain('<bdi>');
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain(nl['routines.steps.titleFlagged']);
  });

  it.each([
    ['idle', ''],
    ['saving', nl['routines.steps.saving']],
    ['saved', nl['topbar.saved']],
  ] as const)('the status line while %s', (save, text) => {
    expect(text).toBeDefined();
    expect(statusText(render(routine({ save })))).toBe(text);
  });

  it('warns about a flagged title only when the label check flagged it', () => {
    expect(render(routine({ titleFlagged: true }))).toContain(nl['routines.steps.titleFlagged']);
    expect(render(routine())).not.toContain(nl['routines.steps.titleFlagged']);
  });

  it('lists the menu entries for a parent with a session', () => {
    expect(menuEntries({ status: 'in', me: { email: 'ouder@example.org' } })).toEqual([
      { id: 'nav.newRoutine', href: '/' },
      { id: 'nav.children', href: '/children' },
      { id: 'nav.savedRoutines', href: '/children' },
      { id: 'nav.saved', href: '/saved' },
      { id: 'nav.guide', href: '/guide' },
      { id: 'nav.settings', href: '/settings/privacy' },
      { id: 'nav.account', href: '/settings/account' },
      { id: 'nav.credits', href: '/credits' },
      { id: 'nav.privacy', href: '/privacy' },
      { id: 'auth.logout', action: 'logout' },
    ]);
  });

  it('offers only login, the tips, credits and privacy when the API says there is no session', () => {
    expect(menuEntries({ status: 'out' })).toEqual([
      { id: 'nav.login', href: '/login' },
      { id: 'nav.guide', href: '/guide' },
      { id: 'nav.credits', href: '/credits' },
      { id: 'nav.privacy', href: '/privacy' },
    ]);
  });

  // While the session loads, or when /me failed (offline, server error), only what works on
  // this device: the saved PDFs and the credits. Never logout, never login.
  it.each(['loading', 'unknown'] as const)('offers only device entries while %s', (status) => {
    expect(menuEntries({ status })).toEqual([
      { id: 'nav.saved', href: '/saved' },
      { id: 'nav.guide', href: '/guide' },
      { id: 'nav.credits', href: '/credits' },
      { id: 'nav.privacy', href: '/privacy' },
    ]);
  });

  it.each(['loading', 'out', 'unknown'] as const)('never offers logout when %s', (status) => {
    expect(menuEntries({ status }).map((e) => e.id)).not.toContain('auth.logout');
  });
});

describe('TopBar title rename (issue #70)', () => {
  const pencil = new RegExp(`<button[^>]*aria-label="${nl['routines.steps.renameTitle']}"`);

  it('offers the pencil only when the editor can store a new title', () => {
    expect(render(routine())).not.toMatch(pencil);
    expect(render(routine({ onRename: () => undefined }))).toMatch(pencil);
  });

  it('starts closed: no title field until the pencil is pressed', () => {
    const html = render(routine({ onRename: () => undefined }));
    expect(html).toMatch(/aria-expanded="false"/);
    expect(html).not.toContain('routine-title-field');
  });
});
