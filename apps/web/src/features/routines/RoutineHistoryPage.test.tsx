import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { titleTag } from '../../test-support/titles';
import type { History } from './library-api';
import { RoutineHistoryView, type HistoryState } from './RoutineHistoryPage';

// Version history of one routine (S-29, DM-03): restore stores an old version as the newest
// one; any version can get a name such as "schooldagen".

const nl = getMessages('nl') as Record<string, string>;
const CHILD = 'c1';
const R = '00000000-0000-4000-8000-000000000001';
const history: History = {
  title: 'Ochtend',
  versions: [
    { version: 2, savedAt: '2026-10-02T07:00:00.000Z', stepCount: 7, name: null },
    { version: 1, savedAt: '2026-10-01T07:00:00.000Z', stepCount: 6, name: 'vakantie' },
  ],
};
const render = (state: HistoryState) =>
  renderToStaticMarkup(
    <I18nProvider>
      <RoutineHistoryView
        childId={CHILD}
        routineId={R}
        state={state}
        onRestore={vi.fn()}
        onSaveName={vi.fn()}
        onClearName={vi.fn()}
      />
    </I18nProvider>,
  );
const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');

describe('RoutineHistoryView', () => {
  it('lists every version newest first with restore and a name field', () => {
    const html = render({ status: 'ready', history });
    expect(html).toContain(titleTag(getMessages('nl'), 'documentTitle.routineHistory'));
    expect(html).toContain('Geschiedenis van <bdi>Ochtend</bdi>');
    expect(html.indexOf('Versie 2,')).toBeLessThan(html.indexOf('Versie 1,'));
    expect(html).toContain(escaped(nl['history.current']!));
    // The current version cannot be restored onto itself from here; older ones can.
    expect(html.match(new RegExp(escaped(nl['history.restore']!), 'g'))).toHaveLength(1);
    expect(html).toContain('Naam: <bdi>vakantie</bdi>');
    expect(html).toContain('value="vakantie"');
    // The 80-character limit is in code points (server check), not UTF-16 units (maxLength).
    expect(html).not.toContain('maxLength');
    expect(html).toContain(`>${nl['history.clearName']}</button>`);
    expect(html).toContain(`href="/routines/${R}?child=${CHILD}"`);
    expect(html).toContain(`href="/children/${CHILD}/routines"`);
  });

  it('says the outcome of a restore, a conflict and a name', () => {
    expect(
      render({ status: 'ready', history, notice: { kind: 'restored', from: 1, version: 3 } }),
    ).toContain('Versie 1 staat terug, als versie 3.');
    expect(render({ status: 'ready', history, notice: { kind: 'conflict' } })).toContain(
      `role="alert">${escaped(nl['history.conflict']!)}`,
    );
    expect(render({ status: 'ready', history, notice: { kind: 'name-taken' } })).toContain(
      escaped(nl['history.nameTaken']!),
    );
    expect(render({ status: 'ready', history, notice: { kind: 'invalid' } })).toContain(
      escaped(nl['history.nameInvalid']!),
    );
    const consent = render({ status: 'ready', history, notice: { kind: 'consent-required' } });
    expect(consent).toContain(`role="alert">${escaped(nl['routines.error.consentRequired']!)}`);
    expect(consent).toContain(`href="/children/${CHILD}/start">${nl['library.toConsent']}</a>`);
  });

  it('names an untitled routine and shows loading and errors', () => {
    expect(render({ status: 'ready', history: { ...history, title: null } })).toContain(
      `<bdi>${nl['history.untitled']}</bdi>`,
    );
    expect(render({ status: 'loading' })).toContain(escaped(nl['history.loading']!));
    expect(render({ status: 'error' })).toContain(escaped(nl['history.error']!));
    expect(render({ status: 'not-found' })).toContain(escaped(nl['history.notFound']!));
    expect(render({ status: 'login-required' })).toContain('href="/login"');
  });
});
