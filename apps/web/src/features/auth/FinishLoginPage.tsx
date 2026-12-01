import { useEffect, useState } from 'react';
import { FormattedMessage } from 'react-intl';
import { DocumentTitle } from '../../DocumentTitle';
import { finishLogin, lookUpLink, tokenFromHash, type LinkError } from './auth-api';

// The page a mailed login link opens (/login/finish#token=...). Opening it does not log in:
// mail prefetchers follow links, so the link is used only when the parent presses the
// button (a POST). The page first shows which address the link is for.

export type FinishLoginState =
  | { status: 'loading' }
  | { status: 'ready'; email: string }
  | { status: 'busy'; email: string }
  | { status: 'done' }
  | { status: 'error'; error: LinkError };

const ERROR_MESSAGES = {
  'link-invalid': 'auth.finish.errorLinkInvalid',
  'rate-limited': 'auth.login.errorRateLimited',
  failed: 'auth.login.errorFailed',
} as const;

interface FinishLoginViewProps {
  state: FinishLoginState;
  onConfirm: () => void;
}

export function FinishLoginView({ state, onConfirm }: FinishLoginViewProps) {
  return (
    <main>
      <DocumentTitle id="documentTitle.loginFinish" />
      <h1>
        <FormattedMessage id="auth.finish.title" />
      </h1>
      {state.status === 'loading' ? (
        <p aria-busy="true">
          <FormattedMessage id="auth.login.loading" />
        </p>
      ) : null}
      {state.status === 'ready' || state.status === 'busy' ? (
        <>
          <p>
            <FormattedMessage id="auth.finish.forEmail" values={{ email: state.email }} />
          </p>
          <button
            type="button"
            onClick={onConfirm}
            disabled={state.status === 'busy'}
            aria-busy={state.status === 'busy' ? true : undefined}
          >
            <FormattedMessage id="auth.finish.submit" />
          </button>
        </>
      ) : null}
      {state.status === 'done' ? (
        <>
          <p role="status">
            <FormattedMessage id="auth.finish.done" />
          </p>
          <p>
            <a className="button-secondary" href="/">
              <FormattedMessage id="auth.back" />
            </a>
          </p>
        </>
      ) : null}
      {state.status === 'error' ? (
        <>
          <p role="alert">
            <FormattedMessage id={ERROR_MESSAGES[state.error]} />
          </p>
          <p>
            <a href="/login">
              <FormattedMessage id="auth.finish.requestNew" />
            </a>
          </p>
        </>
      ) : null}
    </main>
  );
}

interface FinishLoginPageProps {
  /** location.hash, which carries the token. */
  hash: string;
  fetchImpl?: typeof fetch;
  /** Called once the link logged the parent in, so the top bar asks /me again. */
  onSessionChange?: () => void;
}

const NO_LINK: FinishLoginState = { status: 'error', error: 'link-invalid' };

/** Opening the page: looks the link up, never uses it. */
export async function loadFinishLogin(
  token: string | undefined,
  fetchImpl?: typeof fetch,
): Promise<FinishLoginState> {
  if (!token) return NO_LINK;
  const result = await lookUpLink(token, fetchImpl);
  return typeof result === 'string'
    ? { status: 'error', error: result }
    : { status: 'ready', email: result.email };
}

/** Pressing the button: uses the link, only once the address is shown. */
export function confirmFinishLogin(
  token: string | undefined,
  state: FinishLoginState,
  fetchImpl?: typeof fetch,
): Promise<FinishLoginState> | undefined {
  if (!token || state.status !== 'ready') return undefined;
  return finishLogin(token, fetchImpl).then((result) =>
    result === 'logged-in' ? { status: 'done' } : { status: 'error', error: result },
  );
}

export function FinishLoginPage({ hash, fetchImpl, onSessionChange }: FinishLoginPageProps) {
  const [token] = useState(() => tokenFromHash(hash));
  const [state, setState] = useState<FinishLoginState>(() =>
    token ? { status: 'loading' } : NO_LINK,
  );

  useEffect(() => {
    if (!token) return;
    let active = true;
    void loadFinishLogin(token, fetchImpl).then((next) => active && setState(next));
    return () => {
      active = false;
    };
  }, [token, fetchImpl]);

  return (
    <FinishLoginView
      state={state}
      onConfirm={() => {
        const pending = confirmFinishLogin(token, state, fetchImpl);
        if (!pending || state.status !== 'ready') return;
        setState({ status: 'busy', email: state.email });
        void pending.then((next) => {
          setState(next);
          if (next.status === 'done') onSessionChange?.();
        });
      }}
    />
  );
}
