import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { titleTag } from '../../test-support/titles';
import type { RoutineItem } from './library-api';
import { RoutineListView, listAfterDelete, type RoutineListState } from './RoutineListPage';

// Saved routines of one child (S-29): open, history, duplicate and delete (with a confirm step).

const nl = getMessages('nl') as Record<string, string>;
const CHILD = 'c1';
const R = '00000000-0000-4000-8000-000000000001';
const item: RoutineItem = {
  id: R,
  title: 'Ochtend',
  version: 3,
  versionCount: 3,
  stepCount: 7,
  createdAt: '2026-10-01T07:00:00.000Z',
  updatedAt: '2026-10-02T07:00:00.000Z',
  names: ['schooldagen', 'vakantie'],
};
const handlers = { onDuplicate: vi.fn(), onDelete: vi.fn(), onConfirm: vi.fn(), onCancel: vi.fn() };
const render = (state: RoutineListState) =>
  renderToStaticMarkup(
    <I18nProvider>
      <RoutineListView childId={CHILD} state={state} {...handlers} />
    </I18nProvider>,
  );
const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');

describe('RoutineListView', () => {
  it('lists each routine with open, history, duplicate and delete', () => {
    const html = render({ status: 'ready', routines: [item] });
    expect(html).toContain(titleTag(getMessages('nl'), 'documentTitle.routineList'));
    expect(html).toContain(`<h1>${escaped(nl['library.title']!)}</h1>`);
    expect(html).toContain('<bdi>Ochtend</bdi>, versie 3, 7 stappen, gewijzigd op');
    expect(html).toContain('<bdi>schooldagen</bdi>');
    expect(html).toContain('<bdi>vakantie</bdi>');
    expect(html).toContain(`href="/routines/${R}?child=${CHILD}"`);
    expect(html).toContain(`href="/children/${CHILD}/routines/${R}/history"`);
    expect(html).toContain(`>${nl['library.duplicate']}</button>`);
    expect(html).toContain(`>${nl['library.delete']}</button>`);
    expect(html).toContain(
      `href="/children/${CHILD}/pdfs">${escaped(nl['library.storedPdfs']!)}</a>`,
    );
    expect(html).toContain(`href="/?child=${CHILD}"`);
    expect(html).not.toContain(escaped(nl['library.deleteYes']!));
  });

  it('asks before deleting, naming what goes and what stays', () => {
    const html = render({ status: 'ready', routines: [item], confirming: R });
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('<bdi>Ochtend</bdi> verwijderen, met alle versies');
    expect(html).toContain(`>${escaped(nl['library.deleteYes']!)}</button>`);
    expect(html).toContain(`>${nl['library.deleteCancel']}</button>`);
  });

  it('names a routine without a title and says the outcome', () => {
    const html = render({
      status: 'ready',
      routines: [{ ...item, title: null, stepCount: null, names: [] }],
      notice: 'deleted',
    });
    expect(html).toContain(`<bdi>${nl['library.untitled']}</bdi>`);
    // An unknown step count is not shown as zero steps.
    expect(html).not.toContain('0 stappen');
    expect(html).toContain(`>${nl['library.untitled']}</bdi>, versie 3, gewijzigd op`);
    expect(html).toContain(`role="status">${escaped(nl['library.deleted']!)}`);
    expect(html).not.toContain(escaped(nl['library.names']!.split(':')[0]!));
  });

  it('links to the consent screen when a duplicate needs consent to the current wording', () => {
    const html = render({ status: 'ready', routines: [item], notice: 'consent-required' });
    expect(html).toContain(`role="alert">${escaped(nl['routines.error.consentRequired']!)}`);
    expect(html).toContain(`href="/children/${CHILD}/start">${nl['library.toConsent']}</a>`);
  });

  it('keeps Cancel disabled while the delete runs', () => {
    const html = render({ status: 'ready', routines: [item], confirming: R, busy: true });
    expect(html).toContain(`disabled="">${nl['library.deleteCancel']}</button>`);
  });

  it('says when there are none, while loading, and on errors', () => {
    expect(render({ status: 'ready', routines: [] })).toContain(escaped(nl['library.empty']!));
    expect(render({ status: 'loading' })).toContain(escaped(nl['library.loading']!));
    expect(render({ status: 'error' })).toContain(escaped(nl['library.error']!));
    expect(render({ status: 'not-found' })).toContain(escaped(nl['library.notFound']!));
    expect(render({ status: 'login-required' })).toContain('href="/login"');
    expect(render({ status: 'ready', routines: [item], notice: 'failed' })).toContain(
      `role="alert">${escaped(nl['library.failed']!)}`,
    );
  });
});

describe('listAfterDelete', () => {
  it('drops the deleted routine and says so', () => {
    const state: RoutineListState = { status: 'ready', routines: [item], confirming: R };
    expect(listAfterDelete(state, R, 'deleted')).toEqual({
      status: 'ready',
      routines: [],
      notice: 'deleted',
    });
  });

  it('keeps the routine on a failure', () => {
    const state: RoutineListState = { status: 'ready', routines: [item], confirming: R };
    expect(listAfterDelete(state, R, 'failed')).toEqual({
      status: 'ready',
      routines: [item],
      notice: 'failed',
    });
    expect(listAfterDelete(state, R, 'login-required')).toEqual({ status: 'login-required' });
  });
});
