import { useCallback, useEffect, useState } from 'react';
import { FormattedMessage } from 'react-intl';
import { DocumentTitle } from '../../DocumentTitle';
import { downloadPdf } from '../routines/export-api';
import { browserDownload } from '../routines/export-flow';
import { fetchRoutineList } from '../routines/library-api';
import { deviceCaches, pdfFileName, type CacheStorageLike } from '../saved/saved-pdfs';
import {
  deleteStoredPdfEverywhere,
  fetchStoredPdfs,
  kilobytesOf,
  withRoutineTitles,
  type StoredPdfWithTitle,
} from './stored-pdfs-api';
import './stored-pdfs.css';

// Stored PDFs of one child on the server (issue #68, S25-4, PRV-05). The list is the existing
// ownChildGuard GET; open and download use the signed file URL; delete is file-then-record
// after a confirm step (and our Origin), and drops the copy on this device with the same ID.
// Titles come from the child's routine list (the PDF record stores no labels). Titles sit in
// <bdi>. Native controls only.

export type StoredNotice = 'deleted' | 'failed';

export type StoredPdfsState =
  | { status: 'loading' | 'login-required' | 'not-found' | 'error' }
  | {
      status: 'ready';
      pdfs: StoredPdfWithTitle[];
      /** The PDF whose delete waits for the parent's yes. */
      confirming?: string;
      /** A delete is running; the buttons wait. */
      busy?: boolean;
      notice?: StoredNotice;
    };

/** The list after a delete answered. */
export function listAfterDelete(
  state: StoredPdfsState,
  pdfId: string,
  result: 'deleted' | 'login-required' | 'failed',
): StoredPdfsState {
  if (result === 'login-required') return { status: 'login-required' };
  if (state.status !== 'ready') return state;
  const pdfs = result === 'deleted' ? state.pdfs.filter((p) => p.id !== pdfId) : state.pdfs;
  return { status: 'ready', pdfs, notice: result };
}

const Title = ({ title }: { title: string | null }) =>
  title === null || title === '' ? (
    <bdi>
      <FormattedMessage id="storedPdfs.untitled" />
    </bdi>
  ) : (
    <bdi>{title}</bdi>
  );

export function StoredPdfsView({
  childId,
  state,
  onDelete,
  onConfirm,
  onCancel,
  onDownload,
}: {
  childId: string;
  state: StoredPdfsState;
  /** Asks for the confirm step. */
  onDelete: (pdfId: string) => void;
  onConfirm: (pdfId: string) => void;
  onCancel: () => void;
  /**
   * Saves the PDF under its routine title. The file route always names it routine.pdf (no
   * titles in headers), and browsers prefer that header over the link's download name.
   */
  onDownload?: (pdf: StoredPdfWithTitle) => void;
}) {
  const child = encodeURIComponent(childId);
  let body;
  if (state.status === 'loading') {
    body = (
      <p aria-busy="true">
        <FormattedMessage id="storedPdfs.loading" />
      </p>
    );
  } else if (state.status === 'login-required') {
    body = (
      <p>
        <FormattedMessage id="storedPdfs.loginRequired" />{' '}
        <a href="/login">
          <FormattedMessage id="storedPdfs.login" />
        </a>
      </p>
    );
  } else if (state.status === 'not-found' || state.status === 'error') {
    body = (
      <p role="alert">
        <FormattedMessage
          id={state.status === 'error' ? 'storedPdfs.error' : 'storedPdfs.notFound'}
        />
      </p>
    );
  } else if (state.status === 'ready') {
    body = (
      <>
        {state.notice === 'failed' ? (
          <p role="alert">
            <FormattedMessage id="storedPdfs.failed" />
          </p>
        ) : state.notice ? (
          <p role="status">
            <FormattedMessage id="storedPdfs.deleted" />
          </p>
        ) : null}
        {state.pdfs.length === 0 ? (
          <p>
            <FormattedMessage id="storedPdfs.empty" />
          </p>
        ) : (
          <ul className="stored-pdfs">
            {state.pdfs.map((pdf) => {
              const title = <Title title={pdf.title} />;
              return (
                <li key={pdf.id}>
                  <p id={`stored-pdf-${pdf.id}`}>
                    <FormattedMessage
                      id="storedPdfs.item"
                      values={{
                        title,
                        version: pdf.version,
                        pages: pdf.pageCount,
                        createdAt: new Date(pdf.createdAt),
                        kilobytes: kilobytesOf(pdf.byteSize),
                      }}
                    />
                  </p>
                  <p>
                    <a
                      href={pdf.url}
                      target="_blank"
                      rel="noopener"
                      aria-describedby={`stored-pdf-${pdf.id}`}
                    >
                      <FormattedMessage id="storedPdfs.open" />
                    </a>{' '}
                    <a
                      href={pdf.url}
                      download={pdfFileName(pdf.title ?? '')}
                      onClick={(event) => {
                        if (!onDownload) return;
                        event.preventDefault();
                        onDownload(pdf);
                      }}
                      aria-describedby={`stored-pdf-${pdf.id}`}
                    >
                      <FormattedMessage id="storedPdfs.download" />
                    </a>{' '}
                    <button
                      type="button"
                      disabled={state.busy}
                      aria-describedby={`stored-pdf-${pdf.id}`}
                      onClick={() => onDelete(pdf.id)}
                    >
                      <FormattedMessage id="storedPdfs.delete" />
                    </button>
                  </p>
                  {state.confirming === pdf.id ? (
                    <div role="alertdialog" aria-labelledby={`confirm-pdf-${pdf.id}`}>
                      <p id={`confirm-pdf-${pdf.id}`}>
                        <FormattedMessage id="storedPdfs.deleteConfirm" values={{ title }} />
                      </p>
                      <button
                        type="button"
                        autoFocus
                        disabled={state.busy}
                        onClick={() => onConfirm(pdf.id)}
                      >
                        <FormattedMessage id="storedPdfs.deleteYes" />
                      </button>{' '}
                      <button type="button" disabled={state.busy} onClick={onCancel}>
                        <FormattedMessage id="storedPdfs.deleteCancel" />
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </>
    );
  }
  return (
    <main className="stored-pdfs-page">
      <DocumentTitle id="documentTitle.storedPdfs" />
      <h1>
        <FormattedMessage id="storedPdfs.title" />
      </h1>
      <p>
        <FormattedMessage id="storedPdfs.intro" />
      </p>
      {body}
      <p>
        <a href={`/children/${child}/start`}>
          <FormattedMessage id="storedPdfs.back" />
        </a>
      </p>
    </main>
  );
}

export function StoredPdfsPage({
  childId,
  fetchImpl,
  storage = deviceCaches(),
}: {
  childId: string;
  fetchImpl?: typeof fetch;
  storage?: CacheStorageLike | undefined;
}) {
  const [state, setState] = useState<StoredPdfsState>({ status: 'loading' });

  const load = useCallback(
    (notice?: StoredNotice) =>
      fetchStoredPdfs(childId, fetchImpl).then(async (result) => {
        if (typeof result === 'string') {
          setState({ status: result === 'failed' ? 'error' : result });
          return;
        }
        const routines = await fetchRoutineList(childId, fetchImpl);
        const titled = withRoutineTitles(
          result,
          typeof routines === 'string' ? [] : routines.routines,
        );
        setState({ status: 'ready', pdfs: titled, ...(notice && { notice }) });
      }),
    [childId, fetchImpl],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const onDelete = (pdfId: string) =>
    setState((s) =>
      s.status === 'ready' ? { status: 'ready', pdfs: s.pdfs, confirming: pdfId } : s,
    );
  const onCancel = () =>
    setState((s) => (s.status === 'ready' ? { status: 'ready', pdfs: s.pdfs } : s));
  const onConfirm = (pdfId: string) => {
    setState((s) => (s.status === 'ready' ? { ...s, busy: true } : s));
    void deleteStoredPdfEverywhere(childId, pdfId, fetchImpl, storage).then((result) =>
      setState((s) => listAfterDelete(s, pdfId, result)),
    );
  };

  const onDownload = (pdf: StoredPdfWithTitle) => {
    downloadPdf(pdf.url, fetchImpl).then(
      (bytes) => browserDownload(bytes, pdfFileName(pdf.title ?? '')),
      // The plain link still works; the file is then named routine.pdf.
      () => window.location.assign(pdf.url),
    );
  };

  return (
    <StoredPdfsView
      childId={childId}
      state={state}
      onDelete={onDelete}
      onConfirm={onConfirm}
      onCancel={onCancel}
      onDownload={onDownload}
    />
  );
}
