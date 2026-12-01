import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { titleTag } from '../../test-support/titles';
import { LoginPage, LoginView, type LoginState } from './LoginPage';

const nl = getMessages('nl-BE');
const en = getMessages('en-IE');
const noop = () => {};
const handlers = {
  onRequestLink: noop,
  onRestart: noop,
  onPasskeySignIn: noop,
  onAddPasskey: noop,
  onLogOut: noop,
};

const render = (state: LoginState, passkeys = true) =>
  renderToStaticMarkup(
    <I18nProvider>
      <LoginView state={state} passkeysAvailable={passkeys} {...handlers} />
    </I18nProvider>,
  );

describe('LoginView', () => {
  it('shows an email field with a label and the send button', () => {
    const html = render({ status: 'form' });
    expect(html).toContain(`<h1>${nl['auth.login.title']}</h1>`);
    expect(html).toMatch(/<label for="login-email">/);
    expect(html).toContain('type="email"');
    expect(html).toContain('autoComplete="email"');
    expect(html).toContain(nl['auth.login.submit']);
  });

  it('offers passkey sign-in only when the browser supports it', () => {
    expect(render({ status: 'form' }, true)).toContain(nl['auth.passkey.signIn']);
    expect(render({ status: 'form' }, false)).not.toContain(nl['auth.passkey.signIn']);
  });

  it('shows the "check your mail" state', () => {
    const html = render({ status: 'sent' });
    expect(html).toContain(nl['auth.login.sent']);
    expect(html).toContain('role="status"');
    expect(html).not.toContain('type="email"');
  });

  it.each([
    ['invalid-email', 'auth.login.errorInvalidEmail'],
    ['rate-limited', 'auth.login.errorRateLimited'],
    ['link-invalid', 'auth.login.errorLinkInvalid'],
    ['failed', 'auth.login.errorFailed'],
    ['passkey-failed', 'auth.passkey.failed'],
    ['email-local-part-not-ascii', 'auth.login.errorEmailLocalPart'],
  ] as const)('shows the %s error as an alert', (error, key) => {
    const html = render({ status: 'form', error });
    expect(html).toContain('role="alert"');
    expect(html).toContain(nl[key]);
  });

  it('explains the non-ASCII local part error in English too (S19-5)', () => {
    const html = renderToStaticMarkup(
      <I18nProvider locale="en-IE">
        <LoginView
          state={{ status: 'form', error: 'email-local-part-not-ascii' }}
          passkeysAvailable={false}
          {...handlers}
        />
      </I18nProvider>,
    );
    expect(html).toContain(en['auth.login.errorEmailLocalPart']);
    expect(en['auth.login.errorEmailLocalPart']).not.toBe(nl['auth.login.errorEmailLocalPart']);
  });

  it.each([
    [{ status: 'loading' }],
    [{ status: 'form' }],
    [{ status: 'sent' }],
    [{ status: 'logged-in', email: 'a@b.be' }],
  ] as const)('%j has the login page title', (state) => {
    expect(render(state)).toContain(titleTag(nl, 'documentTitle.login'));
  });

  it('after login shows the account, an add-passkey action and log out', () => {
    const html = render({ status: 'logged-in', email: 'ouder@example.org' });
    expect(html).toContain(nl['auth.account.title']);
    expect(html).toContain('ouder@example.org');
    expect(html).toContain(nl['auth.passkey.add']);
    expect(html).toContain(nl['auth.passkey.addHint']);
    expect(html).toContain(nl['auth.logout']);
    expect(html).not.toContain('type="email"');
  });

  it('hides add-passkey when the browser has no passkey support', () => {
    const html = render({ status: 'logged-in', email: 'ouder@example.org' }, false);
    expect(html).not.toContain(nl['auth.passkey.add']);
  });

  it('confirms an added passkey and reports a failed one', () => {
    expect(render({ status: 'logged-in', email: 'a@b.be', passkey: 'added' })).toContain(
      nl['auth.passkey.added'],
    );
    expect(render({ status: 'logged-in', email: 'a@b.be', passkey: 'failed' })).toContain(
      nl['auth.passkey.addFailed'],
    );
  });
});

describe('LoginPage', () => {
  it('starts in the loading state', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <LoginPage fetchImpl={() => new Promise(() => {})} />
      </I18nProvider>,
    );
    expect(html).toContain(nl['auth.login.loading']);
  });
});
