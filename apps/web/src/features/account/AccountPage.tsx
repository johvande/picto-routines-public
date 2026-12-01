import { useEffect, useState, type FormEvent } from 'react';
import { FormattedMessage } from 'react-intl';
import { DocumentTitle } from '../../DocumentTitle';
import { fetchMe, requestLink } from '../auth/auth-api';
import {
  EXPORT_FILE_NAME,
  FRESH_LOGIN_MINUTES,
  deleteMyAccount,
  downloadMyData,
} from './account-api';

// My data and account (S-33, PRV-05): download everything as one ZIP, or delete the account.
// Deleting needs a confirm step: the parent types their own email address (the API checks it
// too). It also needs a login from the last 10 minutes (S33-9): when the API answers
// `fresh-login-required`, the page says why and offers a new magic link to the account's
// address; after that login the parent comes back here. After the deletion the PDFs kept in this browser are gone; other devices keep theirs
// until logout there, and the page says so. Focus moves to each new message for keyboard and
// screen reader users.

export type DownloadState = 'idle' | 'busy' | 'done' | 'too-large' | 'failed';

export type FreshLinkState = 'sending' | 'sent' | 'rate-limited' | 'failed';

export type AccountState =
  | { status: 'loading' }
  | { status: 'login-required' }
  | { status: 'error' }
  | {
      status: 'ready';
      email: string;
      download: DownloadState;
      /** The confirm step is open. */
      confirming: boolean;
      /** What the parent typed in the confirm step. */
      typed: string;
      deleting: boolean;
      deleteError?: 'mismatch' | 'fresh-login' | 'failed';
      /** The new login link asked for after `fresh-login` (S33-9). */
      freshLink?: FreshLinkState;
    }
  | { status: 'deleted'; confirmationSent: boolean };

/** Ref callback that moves keyboard and screen reader focus to the element. */
const focusElement = (element: HTMLElement | null) => element?.focus();

const DOWNLOAD_MESSAGES = {
  busy: 'account.export.busy',
  done: 'account.export.done',
  'too-large': 'account.export.tooLarge',
  failed: 'account.export.failed',
} as const;

export interface AccountViewProps {
  state: AccountState;
  onDownload: () => void;
  onStartDelete: () => void;
  onCancelDelete: () => void;
  onTyped: (value: string) => void;
  onConfirmDelete: () => void;
  /** Mails a new magic link to the account's address (S33-9). */
  onRequestFreshLink: () => void;
}

const DELETE_ERROR_MESSAGES = {
  mismatch: 'account.delete.mismatch',
  'fresh-login': 'account.delete.freshLogin',
  failed: 'account.delete.failed',
} as const;

const FRESH_LINK_MESSAGES = {
  sending: 'account.delete.freshLoginSending',
  sent: 'account.delete.freshLoginSent',
  'rate-limited': 'auth.login.errorRateLimited',
  failed: 'auth.login.errorFailed',
} as const;

function FreshLogin({
  state,
  onRequestFreshLink,
}: {
  state: Extract<AccountState, { status: 'ready' }>;
  onRequestFreshLink: () => void;
}) {
  const link = state.freshLink;
  const busy = link === 'sending';
  return (
    <>
      {/* Focus moves here with the message, so Enter asks for the link. */}
      <button
        type="button"
        ref={focusElement}
        aria-disabled={busy ? true : undefined}
        onClick={() => {
          if (!busy) onRequestFreshLink();
        }}
      >
        <FormattedMessage id="account.delete.freshLoginSend" />
      </button>
      {link === 'rate-limited' || link === 'failed' ? (
        // Keyed apart from the status line: a new node is announced, a changed role is not.
        <p role="alert" key="fresh-link-alert">
          <FormattedMessage
            id={FRESH_LINK_MESSAGES[link]}
            values={{ email: <bdi>{state.email}</bdi> }}
          />
        </p>
      ) : (
        <p role="status" key="fresh-link-status" aria-busy={busy ? true : undefined}>
          {link ? (
            <FormattedMessage
              id={FRESH_LINK_MESSAGES[link]}
              values={{ email: <bdi>{state.email}</bdi> }}
            />
          ) : null}
        </p>
      )}
    </>
  );
}

function ReadyView({
  state,
  onDownload,
  onStartDelete,
  onCancelDelete,
  onTyped,
  onConfirmDelete,
  onRequestFreshLink,
}: AccountViewProps & { state: Extract<AccountState, { status: 'ready' }> }) {
  const downloadMessage = state.download === 'idle' ? undefined : DOWNLOAD_MESSAGES[state.download];
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!state.deleting) onConfirmDelete();
  };
  return (
    <>
      <section aria-labelledby="account-export">
        <h2 id="account-export">
          <FormattedMessage id="account.export.title" />
        </h2>
        <p>
          <FormattedMessage id="account.export.body" />
        </p>
        {/* Not `disabled`: the button keeps focus while the ZIP is made. */}
        <button
          type="button"
          aria-disabled={state.download === 'busy' ? true : undefined}
          aria-busy={state.download === 'busy' ? true : undefined}
          onClick={() => {
            if (state.download !== 'busy') onDownload();
          }}
        >
          <FormattedMessage id="account.export.button" />
        </button>
        <p
          role={state.download === 'too-large' || state.download === 'failed' ? 'alert' : 'status'}
        >
          {downloadMessage ? (
            <FormattedMessage id={downloadMessage} values={{ file: EXPORT_FILE_NAME }} />
          ) : null}
        </p>
      </section>
      <section aria-labelledby="account-delete">
        <h2 id="account-delete">
          <FormattedMessage id="account.delete.title" />
        </h2>
        <p>
          <FormattedMessage id="account.delete.body" />
        </p>
        {state.confirming ? (
          <form role="alertdialog" aria-labelledby="account-delete-confirm" onSubmit={onSubmit}>
            <p id="account-delete-confirm">
              <FormattedMessage
                id="account.delete.confirmTitle"
                values={{ email: <bdi>{state.email}</bdi> }}
              />
            </p>
            <p>
              <label htmlFor="account-delete-email">
                <FormattedMessage id="account.delete.emailLabel" />
              </label>{' '}
              <input
                id="account-delete-email"
                type="email"
                autoComplete="off"
                spellCheck={false}
                ref={focusElement}
                value={state.typed}
                aria-invalid={state.deleteError === 'mismatch' ? true : undefined}
                aria-describedby={state.deleteError ? 'account-delete-error' : undefined}
                onChange={(event) => onTyped(event.target.value)}
              />
            </p>
            {state.deleteError ? (
              <p id="account-delete-error" role="alert">
                <FormattedMessage
                  id={DELETE_ERROR_MESSAGES[state.deleteError]}
                  values={{ minutes: FRESH_LOGIN_MINUTES }}
                />
              </p>
            ) : null}
            {state.deleteError === 'fresh-login' ? (
              <FreshLogin state={state} onRequestFreshLink={onRequestFreshLink} />
            ) : null}
            {state.deleting ? (
              <p role="status" aria-busy="true">
                <FormattedMessage id="account.delete.busy" />
              </p>
            ) : null}
            <button type="submit" aria-disabled={state.deleting ? true : undefined}>
              <FormattedMessage id="account.delete.confirm" />
            </button>{' '}
            <button
              type="button"
              aria-disabled={state.deleting ? true : undefined}
              onClick={() => {
                if (!state.deleting) onCancelDelete();
              }}
            >
              <FormattedMessage id="account.delete.cancel" />
            </button>
          </form>
        ) : (
          <button type="button" onClick={onStartDelete}>
            <FormattedMessage id="account.delete.start" />
          </button>
        )}
      </section>
    </>
  );
}

export function AccountView(props: AccountViewProps) {
  const { state } = props;
  if (state.status === 'deleted') {
    return (
      <main>
        <DocumentTitle id="documentTitle.account" />
        <h1 tabIndex={-1} ref={focusElement}>
          <FormattedMessage id="account.deleted.title" />
        </h1>
        <p>
          <FormattedMessage id="account.deleted.body" />
        </p>
        <p>
          <FormattedMessage
            id={
              state.confirmationSent ? 'account.deleted.emailSent' : 'account.deleted.emailNotSent'
            }
          />
        </p>
        <p>
          <FormattedMessage id="account.deleted.otherDevices" />
        </p>
        <p>
          <a href="/">
            <FormattedMessage id="account.deleted.home" />
          </a>
        </p>
      </main>
    );
  }
  let body;
  if (state.status === 'ready') body = <ReadyView {...props} state={state} />;
  else if (state.status === 'loading') {
    body = (
      <p aria-busy="true">
        <FormattedMessage id="account.loading" />
      </p>
    );
  } else if (state.status === 'login-required') {
    body = (
      <p>
        <FormattedMessage id="account.loginRequired" />{' '}
        <a href="/login">
          <FormattedMessage id="account.login" />
        </a>
      </p>
    );
  } else {
    body = (
      <p role="alert">
        <FormattedMessage id="account.error" />
      </p>
    );
  }
  return (
    <main>
      <DocumentTitle id="documentTitle.account" />
      <h1>
        <FormattedMessage id="account.title" />
      </h1>
      {body}
      <p>
        <a href="/">
          <FormattedMessage id="account.back" />
        </a>
      </p>
    </main>
  );
}

/** Saves the ZIP through a temporary link; the object URL is released right after. */
function saveBlob(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = EXPORT_FILE_NAME;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function AccountPage({ fetchImpl }: { fetchImpl?: typeof fetch }) {
  const [state, setState] = useState<AccountState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    fetchMe(fetchImpl).then(
      (me) => {
        if (!active) return;
        setState(
          me
            ? {
                status: 'ready',
                email: me.email,
                download: 'idle',
                confirming: false,
                typed: '',
                deleting: false,
              }
            : { status: 'login-required' },
        );
      },
      () => active && setState({ status: 'error' }),
    );
    return () => {
      active = false;
    };
  }, [fetchImpl]);

  const update = (change: Partial<Extract<AccountState, { status: 'ready' }>>) =>
    setState((s) => (s.status === 'ready' ? { ...s, ...change } : s));

  const onDownload = () => {
    update({ download: 'busy' });
    void downloadMyData(fetchImpl).then((result) => {
      if (result === 'login-required') return setState({ status: 'login-required' });
      if (result instanceof Blob) {
        saveBlob(result);
        return update({ download: 'done' });
      }
      return update({ download: result });
    });
  };

  const onConfirmDelete = () => {
    if (state.status !== 'ready') return;
    const typed = state.typed;
    setState((s) => (s.status === 'ready' ? { ...withoutError(s), deleting: true } : s));
    void deleteMyAccount(typed, fetchImpl).then((result) => {
      if (result === 'login-required') return setState({ status: 'login-required' });
      if (result === 'mismatch' || result === 'failed') {
        return update({ deleting: false, deleteError: result });
      }
      if (result === 'fresh-login-required') {
        return update({ deleting: false, deleteError: 'fresh-login' });
      }
      return setState({ status: 'deleted', confirmationSent: result.confirmationSent });
    });
  };

  const onRequestFreshLink = () => {
    if (state.status !== 'ready') return;
    update({ freshLink: 'sending' });
    void requestLink(state.email, fetchImpl).then((result) =>
      update({
        freshLink: result === 'sent' || result === 'rate-limited' ? result : 'failed',
      }),
    );
  };

  return (
    <AccountView
      state={state}
      onDownload={onDownload}
      onStartDelete={() => update({ confirming: true, typed: '' })}
      onCancelDelete={() =>
        setState((s) =>
          s.status === 'ready' ? { ...withoutError(s), confirming: false, typed: '' } : s,
        )
      }
      onTyped={(typed) => update({ typed })}
      onConfirmDelete={onConfirmDelete}
      onRequestFreshLink={onRequestFreshLink}
    />
  );
}

/** A copy of the ready state without the delete error and its login link. */
function withoutError(
  s: Extract<AccountState, { status: 'ready' }>,
): Extract<AccountState, { status: 'ready' }> {
  const copy = { ...s };
  delete copy.deleteError;
  delete copy.freshLink;
  return copy;
}
