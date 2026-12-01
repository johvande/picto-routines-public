import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { FormattedMessage } from 'react-intl';
import { DocumentTitle } from '../../DocumentTitle';
import { fetchMe, logOut, loginErrorFromSearch, requestLink, type LoginError } from './auth-api';
import { addPasskey, browserPasskeys, signInWithPasskey, type PasskeyBrowser } from './webauthn';

// Login page (S-19, ADR-0083): email magic link, optional passkeys. The email address the
// parent typed is shown back only to them, after login.

export type LoginState =
  | { status: 'loading' }
  | { status: 'form'; error?: LoginError | 'passkey-failed' }
  | { status: 'sent' }
  | { status: 'logged-in'; email: string; passkey?: 'added' | 'failed' };

const ERROR_MESSAGES = {
  'invalid-email': 'auth.login.errorInvalidEmail',
  'email-local-part-not-ascii': 'auth.login.errorEmailLocalPart',
  'rate-limited': 'auth.login.errorRateLimited',
  'link-invalid': 'auth.login.errorLinkInvalid',
  failed: 'auth.login.errorFailed',
  'passkey-failed': 'auth.passkey.failed',
} as const;

interface LoginViewProps {
  state: LoginState;
  passkeysAvailable: boolean;
  onRequestLink: (email: string) => void;
  onRestart: () => void;
  onPasskeySignIn: () => void;
  onAddPasskey: () => void;
  onLogOut: () => void;
}

export function LoginView({
  state,
  passkeysAvailable,
  onRequestLink,
  onRestart,
  onPasskeySignIn,
  onAddPasskey,
  onLogOut,
}: LoginViewProps) {
  if (state.status === 'loading') {
    return (
      <main>
        <DocumentTitle id="documentTitle.login" />
        <h1>
          <FormattedMessage id="auth.login.title" />
        </h1>
        <p aria-busy="true">
          <FormattedMessage id="auth.login.loading" />
        </p>
      </main>
    );
  }

  if (state.status === 'logged-in') {
    return (
      <main>
        <DocumentTitle id="documentTitle.login" />
        <h1>
          <FormattedMessage id="auth.account.title" />
        </h1>
        <p>
          <FormattedMessage id="auth.account.loggedInAs" values={{ email: state.email }} />
        </p>
        {passkeysAvailable ? (
          <section>
            <p>
              <FormattedMessage id="auth.passkey.addHint" />
            </p>
            <button type="button" onClick={onAddPasskey}>
              <FormattedMessage id="auth.passkey.add" />
            </button>
            {state.passkey === 'added' ? (
              <p role="status">
                <FormattedMessage id="auth.passkey.added" />
              </p>
            ) : null}
            {state.passkey === 'failed' ? (
              <p role="alert">
                <FormattedMessage id="auth.passkey.addFailed" />
              </p>
            ) : null}
          </section>
        ) : null}
        <button type="button" onClick={onLogOut}>
          <FormattedMessage id="auth.logout" />
        </button>
        <p>
          <a href="/">
            <FormattedMessage id="auth.back" />
          </a>
        </p>
      </main>
    );
  }

  if (state.status === 'sent') {
    return (
      <main>
        <DocumentTitle id="documentTitle.login" />
        <h1>
          <FormattedMessage id="auth.login.title" />
        </h1>
        <p role="status">
          <FormattedMessage id="auth.login.sent" />
        </p>
        <button type="button" onClick={onRestart}>
          <FormattedMessage id="auth.login.again" />
        </button>
      </main>
    );
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get('email');
    onRequestLink(typeof email === 'string' ? email : '');
  };

  return (
    <main>
      <DocumentTitle id="documentTitle.login" />
      <h1>
        <FormattedMessage id="auth.login.title" />
      </h1>
      <p>
        <FormattedMessage id="auth.login.intro" />
      </p>
      {state.error ? (
        <p role="alert">
          <FormattedMessage id={ERROR_MESSAGES[state.error]} />
        </p>
      ) : null}
      <form onSubmit={submit}>
        <label htmlFor="login-email">
          <FormattedMessage id="auth.login.emailLabel" />
        </label>
        <input id="login-email" name="email" type="email" autoComplete="email" required />
        <button type="submit">
          <FormattedMessage id="auth.login.submit" />
        </button>
      </form>
      {passkeysAvailable ? (
        <button type="button" onClick={onPasskeySignIn}>
          <FormattedMessage id="auth.passkey.signIn" />
        </button>
      ) : null}
      <p>
        <a href="/privacy">
          <FormattedMessage id="auth.login.privacy" />
        </a>
      </p>
    </main>
  );
}

interface LoginPageProps {
  fetchImpl?: typeof fetch;
  passkeys?: PasskeyBrowser;
  /** location.search, for the error the link check redirects with. */
  search?: string;
  /** Called after a passkey sign-in or a logout here, so the top bar asks /me again. */
  onSessionChange?: () => void;
}

export function LoginPage({ fetchImpl, passkeys, search = '', onSessionChange }: LoginPageProps) {
  const [state, setState] = useState<LoginState>({ status: 'loading' });
  const [browser] = useState(() => passkeys ?? browserPasskeys());

  const load = useCallback(
    (onDone: (state: LoginState) => void) =>
      fetchMe(fetchImpl).then(
        (me) =>
          onDone(
            me
              ? { status: 'logged-in', email: me.email }
              : { status: 'form', error: loginErrorFromSearch(search) },
          ),
        () => onDone({ status: 'form', error: 'failed' }),
      ),
    [fetchImpl, search],
  );

  useEffect(() => {
    let active = true;
    void load((next) => active && setState(next));
    return () => {
      active = false;
    };
  }, [load]);

  return (
    <LoginView
      state={state}
      passkeysAvailable={browser !== undefined}
      onRequestLink={(email) => {
        void requestLink(email, fetchImpl).then((result) =>
          setState(result === 'sent' ? { status: 'sent' } : { status: 'form', error: result }),
        );
      }}
      onRestart={() => setState({ status: 'form' })}
      onPasskeySignIn={() => {
        if (!browser) return;
        void signInWithPasskey(browser, fetchImpl).then((ok) => {
          if (!ok) return setState({ status: 'form', error: 'passkey-failed' });
          onSessionChange?.();
          return load(setState);
        });
      }}
      onAddPasskey={() => {
        if (!browser || state.status !== 'logged-in') return;
        const { email } = state;
        void addPasskey(browser, fetchImpl).then((ok) =>
          setState({ status: 'logged-in', email, passkey: ok ? 'added' : 'failed' }),
        );
      }}
      onLogOut={() => {
        // As before: back to the form either way (this screen's look stays until a later story).
        void logOut(fetchImpl)
          .catch(() => undefined)
          .finally(() => {
            setState({ status: 'form' });
            onSessionChange?.();
          });
      }}
    />
  );
}
