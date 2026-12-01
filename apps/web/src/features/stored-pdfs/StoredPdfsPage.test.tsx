import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { titleTag } from '../../test-support/titles';
import type { StoredPdfWithTitle } from './stored-pdfs-api';
import { StoredPdfsView, listAfterDelete, type StoredPdfsState } from './StoredPdfsPage';

// Stored PDFs of one child on the server (issue #68): list, open/download via the signed
// file route, delete after a confirm step. Titles sit in <bdi>. Native controls only.

const nl = getMessages('nl') as Record<string, string>;
const CHILD = 'c1';
const PDF_ID = '00000000-0000-4000-8000-000000000001';
const URL = `/v1/pdf-files/${PDF_ID}?e=1999999999&s=abc`;
const item: StoredPdfWithTitle = {
  id: PDF_ID,
  routineId: '0b6a7c1e-1d2f-4a3b-8c4d-5e6f7a8b9c0d',
  version: 2,
  pageCount: 3,
  byteSize: 2048,
  createdAt: '2026-11-01T08:00:00.000Z',
  url: URL,
  expiresAt: '2026-11-01T08:05:00.000Z',
  title: 'Ochtend',
};
const handlers = { onDelete: vi.fn(), onConfirm: vi.fn(), onCancel: vi.fn() };
const render = (state: StoredPdfsState) =>
  renderToStaticMarkup(
    <I18nProvider>
      <StoredPdfsView childId={CHILD} state={state} {...handlers} />
    </I18nProvider>,
  );
const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');

describe('StoredPdfsView', () => {
  it('lists each PDF with routine, version, date, pages and size, and open, download and delete', () => {
    const html = render({ status: 'ready', pdfs: [item] });
    expect(html).toContain(
      titleTag(getMessages('nl'), 'documentTitle.storedPdfs').replaceAll("'", '&#x27;'),
    );
    expect(html).toContain(`<h1>${escaped(nl['storedPdfs.title']!)}</h1>`);
    expect(html).toContain(escaped(nl['storedPdfs.intro']!));
    expect(html).toContain('<bdi>Ochtend</bdi>, versie 2, 3 pagina&#x27;s');
    expect(html).toContain('2 kB');
    expect(html).toContain(
      `href="${escaped(URL)}" target="_blank" rel="noopener" aria-describedby="stored-pdf-${PDF_ID}"`,
    );
    expect(html).toContain(`download="Ochtend.pdf"`);
    expect(html).toContain(`>${nl['storedPdfs.delete']}</button>`);
    expect(html).toContain(`href="/children/${CHILD}/start">${nl['storedPdfs.back']}</a>`);
    expect(html).not.toContain(escaped(nl['storedPdfs.deleteYes']!));
  });

  it('asks before deleting, naming the server file and the copy on this device', () => {
    const html = render({ status: 'ready', pdfs: [item], confirming: PDF_ID });
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('<bdi>Ochtend</bdi> van de server verwijderen');
    expect(html).toContain('kopie op dit toestel');
    expect(html).toContain(`>${escaped(nl['storedPdfs.deleteYes']!)}</button>`);
    expect(html).toContain(`>${nl['storedPdfs.deleteCancel']}</button>`);
  });

  it('names a PDF without a title and says the outcome', () => {
    const html = render({
      status: 'ready',
      pdfs: [{ ...item, title: null }],
      notice: 'deleted',
    });
    expect(html).toContain(`<bdi>${nl['storedPdfs.untitled']}</bdi>`);
    expect(html).toContain(`role="status">${escaped(nl['storedPdfs.deleted']!)}`);
  });

  it('keeps Cancel disabled while the delete runs', () => {
    const html = render({ status: 'ready', pdfs: [item], confirming: PDF_ID, busy: true });
    expect(html).toContain(`disabled="">${nl['storedPdfs.deleteCancel']}</button>`);
  });

  it('says when there are none, while loading, and on errors', () => {
    expect(render({ status: 'ready', pdfs: [] })).toContain(escaped(nl['storedPdfs.empty']!));
    expect(render({ status: 'loading' })).toContain(escaped(nl['storedPdfs.loading']!));
    expect(render({ status: 'error' })).toContain(escaped(nl['storedPdfs.error']!));
    expect(render({ status: 'not-found' })).toContain(escaped(nl['storedPdfs.notFound']!));
    expect(render({ status: 'login-required' })).toContain('href="/login"');
    expect(render({ status: 'ready', pdfs: [item], notice: 'failed' })).toContain(
      `role="alert">${escaped(nl['storedPdfs.failed']!)}`,
    );
  });
});

describe('listAfterDelete', () => {
  it('drops the deleted PDF and says so', () => {
    const state: StoredPdfsState = { status: 'ready', pdfs: [item], confirming: PDF_ID };
    expect(listAfterDelete(state, PDF_ID, 'deleted')).toEqual({
      status: 'ready',
      pdfs: [],
      notice: 'deleted',
    });
  });

  it('keeps the PDF on a failure', () => {
    const state: StoredPdfsState = { status: 'ready', pdfs: [item], confirming: PDF_ID };
    expect(listAfterDelete(state, PDF_ID, 'failed')).toEqual({
      status: 'ready',
      pdfs: [item],
      notice: 'failed',
    });
    expect(listAfterDelete(state, PDF_ID, 'login-required')).toEqual({ status: 'login-required' });
  });
});
