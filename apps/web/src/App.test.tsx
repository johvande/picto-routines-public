import { getMessages } from '@picto/i18n';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { menuEntries } from './components/TopBar';
import { I18nProvider } from './I18nProvider';
import { titleTag } from './test-support/titles';

function render(locale?: string, path?: string, search?: string, hash?: string): string {
  return renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <App path={path} search={search} hash={hash} />
    </I18nProvider>,
  );
}

/** `/` while the session loads: the editor's heading and loading line (the title is hoisted). */
const typeScreenLoading = (locale: string) => {
  const m = getMessages(locale);
  return `<main class="routine-editor" aria-busy="true"><h1>${m['routines.editor.title']}</h1><p>${m['routines.editor.loading']}</p></main>`;
};
const TYPE_SCREEN_LOADING = typeScreenLoading('nl-BE');

describe('App', () => {
  // Static rendering never has the session: `/` waits for it, then shows the login or the
  // type screen (design 6.4; the e2e type-screen spec covers both).
  it('shows / as busy while the session loads, in the Dutch and the English message file', () => {
    expect(render()).toContain(TYPE_SCREEN_LOADING);
    expect(render()).toContain(titleTag(getMessages('nl-BE'), 'documentTitle.routineEditor'));
    expect(render('en-IE')).toContain(typeScreenLoading('en-IE'));
    expect(render('en-IE')).toContain(
      titleTag(getMessages('en-IE'), 'documentTitle.routineEditor'),
    );
  });

  it('redirects /routines/new to the type screen: no editor of its own', () => {
    const html = render(undefined, '/routines/new', '?child=c1');
    expect(html).not.toContain(getMessages('nl-BE')['routines.editor.loading']);
    expect(html).not.toContain('<main');
  });

  it('opens a new routine from the menu on /, the type screen', () => {
    const entries = menuEntries({ status: 'in', me: { email: 'ouder@example.org' } });
    expect(entries.find((e) => e.id === 'nav.newRoutine')).toEqual({
      id: 'nav.newRoutine',
      href: '/',
    });
  });

  it('shows the PDFs saved on this device on /saved (S-25)', () => {
    const name = getMessages('nl-BE')['nav.saved'].replaceAll("'", '&#x27;');
    expect(render(undefined, '/saved')).toContain(`<h1>${name}</h1>`);
  });

  it('shows the login page on /login', () => {
    expect(render(undefined, '/login')).toContain(
      `<h1>${getMessages('nl-BE')['auth.login.title']}</h1>`,
    );
  });

  it('shows the finish page on /login/finish, the page the mailed link opens', () => {
    expect(render(undefined, '/login/finish')).toContain(
      `<h1>${getMessages('nl-BE')['auth.finish.title']}</h1>`,
    );
  });

  it('shows the children page on /children', () => {
    const html = render(undefined, '/children');
    expect(html).toContain(`<h1>${getMessages('nl-BE')['children.title']}</h1>`);
    expect(html).toContain(getMessages('nl-BE')['children.intro']);
  });

  it('shows the saved routines of a child and the history of one routine (S-29)', () => {
    const nl = getMessages('nl-BE');
    const child = '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d';
    const routine = '00000000-0000-4000-8000-000000000001';
    expect(render(undefined, `/children/${child}/routines`)).toContain(nl['library.loading']);
    expect(render(undefined, `/children/${child}/routines/${routine}/history`)).toContain(
      nl['history.loading'],
    );
  });

  it('shows the stored PDFs of a child (issue #68)', () => {
    const child = '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d';
    expect(render(undefined, `/children/${child}/pdfs`)).toContain(
      getMessages('nl-BE')['storedPdfs.loading'].replaceAll("'", '&#x27;'),
    );
  });

  it('opens a saved routine in the editor on /routines/:id (S-29)', () => {
    const html = render(undefined, '/routines/00000000-0000-4000-8000-000000000001', '?child=c1');
    expect(html).toContain(getMessages('nl-BE')['routines.editor.loading']);
  });

  it('shows the routine start page (consent gate) on /children/:id/start', () => {
    const html = render(undefined, '/children/6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d/start');
    expect(html).toContain(getMessages('nl-BE')['children.loading']);
    expect(html).toContain(`<a href="/children">${getMessages('nl-BE')['children.back']}</a>`);
  });

  it('shows the privacy settings page on /settings/privacy', () => {
    const html = render(undefined, '/settings/privacy');
    expect(html).toContain(`<h1>${getMessages('nl-BE')['settings.privacy.title']}</h1>`);
    expect(html).toContain(getMessages('nl-BE')['settings.privacy.loading']);
  });

  it('shows the credits page on /credits', () => {
    const html = render(undefined, '/credits');
    expect(html).toContain(`<h1>${getMessages('nl-BE')['credits.title']}</h1>`);
    expect(html).toContain(`<a href="/">${getMessages('nl-BE')['credits.back']}</a>`);
  });

  // Markers captured by rendering each case on the hand-written path switch (before the router).
  it.each([
    ['/credits', '<h1>Bronvermelding</h1>'],
    ['/guide', '<h1>Aan de slag met pictokaarten</h1>'],
    ['/login', '<h1>Inloggen</h1><p aria-busy="true">Even laden.</p>'],
    ['/children', '<h1>Kinderen</h1><p>Maak een profiel per kind.'],
    ['/settings/privacy', '<h1>Privacy-instellingen</h1><p aria-busy="true">Even laden...</p>'],
    ['/settings/account', '<h1>Mijn gegevens en account</h1><p aria-busy="true">Even laden...</p>'],
    ['/saved', '<h1>Bewaarde PDF&#x27;s</h1>'],
    ['/children/c1/start', '<h1>Kinderen</h1><p aria-busy="true">Even laden...</p>'],
    [
      '/children/c1/routines',
      '<h1>Bewaarde routines</h1><p aria-busy="true">Routines laden...</p>',
    ],
    [
      '/children/c1/routines/r1/history',
      '<h1>Geschiedenis</h1><p aria-busy="true">Geschiedenis laden...</p>',
    ],
    ['/routines/r1?child=c1', TYPE_SCREEN_LOADING],
  ])('renders the screen for %s', (url, marker) => {
    const [path, query] = url.split('?');
    expect(render(undefined, path, query === undefined ? '' : `?${query}`)).toContain(marker);
  });

  it('passes the mailed token to the finish page', () => {
    const loading = '<h1>Inloggen afronden</h1><p aria-busy="true">Even laden.</p>';
    expect(render(undefined, '/login/finish', '', '#token=t')).toContain(loading);
    expect(render(undefined, '/login/finish', '', '')).not.toContain(loading);
  });

  // A malformed address acts like `/` (the type screen, or the login when logged out).
  it.each(['/children/%E0%A4%A/start', '/routines/%E0'])(
    'decodes ids and refuses malformed ones: %s acts like /',
    (path) => {
      expect(render(undefined, path)).toContain(TYPE_SCREEN_LOADING);
    },
  );

  it('is driven by React Router', () => {
    const source = readFileSync(new URL('./App.tsx', import.meta.url), 'utf8');
    expect(source).toContain("from 'react-router'");
  });

  it.each(['/CREDITS', '/Routines/New', '/Children/c1/start'])(
    'matches %s case-sensitively, as before',
    (path) => {
      expect(render(undefined, path)).toContain(TYPE_SCREEN_LOADING);
    },
  );
});
