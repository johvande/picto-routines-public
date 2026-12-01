import { useCallback, useEffect, useState } from 'react';
import { FormattedMessage } from 'react-intl';
import { DocumentTitle } from '../../DocumentTitle';
import {
  SAVED_PDFS_MAX,
  deviceCaches,
  listSavedPdfs,
  pdfFileName,
  removeSavedPdf,
  savedPdfUrl,
  type CacheStorageLike,
  type SavedPdf,
} from './saved-pdfs';
import './saved-pdfs.css';

// Saved PDFs on this device (S-25, OFF-01). The list comes from Cache Storage only, never from
// the API, so the page works offline once the service worker has the app. "Open and print"
// opens the PDF in the browser's own viewer (its print button prints at the chosen scale);
// the hint asks for 100 percent (PDF-05). Removing here removes the copy on this device only;
// PDFs stored on the server are listed per child (`/children/:id/pdfs`, issue #68).

export type SavedListState =
  | { status: 'loading' }
  | { status: 'unsupported' }
  | { status: 'ready'; entries: SavedPdf[]; removed?: boolean };

export function SavedPdfsView({
  state,
  onRemove,
}: {
  state: SavedListState;
  onRemove: (id: string) => void;
}) {
  let body;
  if (state.status === 'loading') {
    body = (
      <p aria-busy="true">
        <FormattedMessage id="saved.loading" />
      </p>
    );
  } else if (state.status === 'unsupported') {
    body = (
      <p>
        <FormattedMessage id="saved.unsupported" />
      </p>
    );
  } else if (state.entries.length === 0) {
    body = (
      <p>
        <FormattedMessage id="saved.empty" />
      </p>
    );
  } else {
    body = (
      <ul className="saved-pdfs">
        {state.entries.map((entry) => (
          <li key={entry.id}>
            <p id={`saved-${entry.id}`}>
              <FormattedMessage
                id="saved.item"
                values={{
                  title: (
                    <bdi>
                      {entry.title === '' ? <FormattedMessage id="saved.untitled" /> : entry.title}
                    </bdi>
                  ),
                  version: entry.version,
                  pages: entry.pageCount,
                }}
              />
            </p>
            <p>
              <a
                href={savedPdfUrl(entry.id)}
                target="_blank"
                rel="noopener"
                aria-describedby={`saved-${entry.id}`}
              >
                <FormattedMessage id="saved.open" />
              </a>{' '}
              <a
                href={savedPdfUrl(entry.id)}
                download={pdfFileName(entry.title)}
                aria-describedby={`saved-${entry.id}`}
              >
                <FormattedMessage id="saved.download" />
              </a>{' '}
              <button
                type="button"
                aria-describedby={`saved-${entry.id}`}
                onClick={() => onRemove(entry.id)}
              >
                <FormattedMessage id="saved.remove" />
              </button>
            </p>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <main className="saved-pdfs-page">
      <DocumentTitle id="documentTitle.savedPdfs" />
      <h1>
        <FormattedMessage id="saved.title" />
      </h1>
      <p>
        <FormattedMessage id="saved.intro" />
      </p>
      <p>
        <FormattedMessage id="saved.limit" values={{ max: SAVED_PDFS_MAX }} />
      </p>
      <p>
        <FormattedMessage id="saved.serverCopies" />{' '}
        <a href="/children">
          <FormattedMessage id="nav.children" />
        </a>
      </p>
      <p>
        <FormattedMessage id="routines.export.hint" />
      </p>
      <p role="status" aria-live="polite">
        {state.status === 'ready' && state.removed ? <FormattedMessage id="saved.removed" /> : null}
      </p>
      {body}
      <p>
        <a href="/">
          <FormattedMessage id="saved.back" />
        </a>
      </p>
    </main>
  );
}

export function SavedPdfsPage({
  storage = deviceCaches(),
}: {
  storage?: CacheStorageLike | undefined;
}) {
  const [state, setState] = useState<SavedListState>(
    storage ? { status: 'loading' } : { status: 'unsupported' },
  );

  useEffect(() => {
    if (!storage) return;
    let active = true;
    listSavedPdfs(storage).then(
      (entries) => active && setState({ status: 'ready', entries }),
      () => active && setState({ status: 'unsupported' }),
    );
    return () => {
      active = false;
    };
  }, [storage]);

  const onRemove = useCallback(
    (id: string) => {
      if (!storage) return;
      void removeSavedPdf(storage, id)
        .then(() => listSavedPdfs(storage))
        .then(
          (entries) => setState({ status: 'ready', entries, removed: true }),
          () => setState({ status: 'unsupported' }),
        );
    },
    [storage],
  );

  return <SavedPdfsView state={state} onRemove={onRemove} />;
}
