import { FormattedMessage } from 'react-intl';
import type { PreviewError, PreviewState } from './preview-state';
import type { Preview, PreviewRefusal } from './routines-api';

// Print preview (S-24, PDF-07): the pages are images of the real PDF the server rendered, so
// what the parent sees is what prints. The status line is always in the page, so screen
// readers hear "updating" when a new version loads. A refusal names the fix and shows no
// pages: the old ones would no longer be what prints. Warnings carry step IDs only, never
// labels (ANL-01); they are counted here.

/** Also used by the export (S-25): the same refusals name the same fix. */
export const REFUSAL_MESSAGES = {
  'unresolved-steps': 'routines.preview.error.unresolvedSteps',
  'paper-too-small': 'routines.preview.error.paperTooSmall',
  'paper-size': 'routines.preview.error.paperSize',
  'cards-per-page': 'routines.preview.error.cardsPerPage',
  'bw-not-allowed': 'routines.preview.error.bwNotAllowed',
  'bw-unsupported-asset': 'routines.preview.error.bwUnsupportedAsset',
  'missing-glyphs': 'routines.preview.error.missingGlyphs',
  'footer-too-long': 'routines.preview.error.footerTooLong',
  'photo-missing': 'routines.preview.error.photoMissing',
} as const satisfies Record<PreviewRefusal, string>;

const ERROR_MESSAGES = {
  stale: 'routines.preview.error.stale',
  unavailable: 'routines.preview.error.unavailable',
  failed: 'routines.preview.error.failed',
  // The page shows the login state instead of the editor.
  'login-required': 'routines.editor.loginRequired',
} as const satisfies Record<Exclude<PreviewError, 'refused'>, string>;

function Pages({ preview, busy }: { preview: Preview; busy: boolean }) {
  const truncated = preview.warnings.filter((w) => w.code === 'label-truncated').length;
  const photos = preview.warnings.some((w) => w.code === 'photo-in-colour');
  return (
    <>
      {truncated > 0 ? (
        <p>
          <FormattedMessage id="routines.preview.labelTruncated" values={{ count: truncated }} />
        </p>
      ) : null}
      {photos ? (
        <p>
          <FormattedMessage id="routines.preview.photoInColour" />
        </p>
      ) : null}
      {preview.pageCount > preview.pages.length ? (
        <p>
          <FormattedMessage
            id="routines.preview.more"
            values={{ shown: preview.pages.length, count: preview.pageCount }}
          />
        </p>
      ) : null}
      <ol
        className={busy ? 'preview-pages preview-stale' : 'preview-pages'}
        {...(busy && { 'aria-busy': true })}
      >
        {preview.pages.map((src, i) => (
          <li key={i}>
            <FormattedMessage
              id="routines.preview.page"
              values={{ page: i + 1, count: preview.pageCount }}
            >
              {(alt) => <img src={src} alt={alt.join('')} />}
            </FormattedMessage>
          </li>
        ))}
      </ol>
    </>
  );
}

export function PreviewPanel({ state }: { state: PreviewState }) {
  let body = null;
  if (state.status === 'ready') body = <Pages preview={state.preview} busy={false} />;
  if (state.status === 'loading' && state.last) body = <Pages preview={state.last} busy />;
  if (state.status === 'error') {
    const id =
      state.error === 'refused' && state.reason
        ? REFUSAL_MESSAGES[state.reason]
        : ERROR_MESSAGES[state.error === 'refused' ? 'failed' : state.error];
    body = (
      <p role="alert">
        <FormattedMessage id={id} />
      </p>
    );
  }
  return (
    <section className="preview-panel" aria-labelledby="preview-title">
      <h2 id="preview-title">
        <FormattedMessage id="routines.preview.title" />
      </h2>
      <p role="status" aria-live="polite">
        {state.status === 'loading' ? <FormattedMessage id="routines.preview.loading" /> : null}
      </p>
      {body}
    </section>
  );
}
