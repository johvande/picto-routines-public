import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { AccountView, type AccountState } from './AccountPage';

// My data and account (S-33): the download, the delete step with its typed confirmation and
// the page after the deletion. Playwright (e2e/account-data.spec.ts) drives the real flow.

const nl = getMessages('nl') as Record<string, string>;
const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#x27;');
const noop = () => undefined;
const render = (state: AccountState) =>
  renderToStaticMarkup(
    <I18nProvider>
      <AccountView
        state={state}
        onDownload={noop}
        onStartDelete={noop}
        onCancelDelete={noop}
        onTyped={noop}
        onConfirmDelete={noop}
        onRequestFreshLink={noop}
      />
    </I18nProvider>,
  );
const ready: AccountState = {
  status: 'ready',
  email: 'ouder@example.org',
  download: 'idle',
  confirming: false,
  typed: '',
  deleting: false,
};

describe('AccountView', () => {
  it('offers the download and a delete button that only opens the confirm step', () => {
    const html = render(ready);
    expect(html).toContain(`<h1>${escaped(nl['account.title']!)}</h1>`);
    expect(html).toContain(`>${escaped(nl['account.export.button']!)}</button>`);
    expect(html).toContain(escaped(nl['account.delete.body']!));
    expect(html).toContain(`>${escaped(nl['account.delete.start']!)}</button>`);
    expect(html).not.toContain('alertdialog');
  });

  it('asks the parent to type their address in the confirm step', () => {
    const html = render({ ...ready, confirming: true });
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('<bdi>ouder@example.org</bdi>');
    expect(html).toContain(
      `<label for="account-delete-email">${nl['account.delete.emailLabel']}</label>`,
    );
    expect(html).toContain(`>${escaped(nl['account.delete.confirm']!)}</button>`);
    expect(html).toContain(`>${escaped(nl['account.delete.cancel']!)}</button>`);
  });

  it('shows a wrong address as an alert tied to the field', () => {
    const html = render({ ...ready, confirming: true, deleteError: 'mismatch' });
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="account-delete-error"');
    expect(html).toContain(`role="alert">${escaped(nl['account.delete.mismatch']!)}</p>`);
  });

  it('explains a refused stale login and offers a new magic link (S33-9)', () => {
    const html = render({ ...ready, confirming: true, deleteError: 'fresh-login' });
    const message = nl['account.delete.freshLogin']!.replace(
      '{minutes, plural, one {# minuut} other {# minuten}}',
      '10 minuten',
    );
    expect(html).toContain(`id="account-delete-error" role="alert">${escaped(message)}</p>`);
    expect(html).toContain(`>${escaped(nl['account.delete.freshLoginSend']!)}</button>`);
    // The address was right: the field is not marked wrong.
    expect(html).not.toContain('aria-invalid');
    // An empty live region is there before the link is asked for, so its text is announced.
    expect(html).toContain('<p role="status"></p>');
  });

  it('reports the new login link as sent, with the address, or as failed', () => {
    const at = (freshLink: 'sending' | 'sent' | 'rate-limited' | 'failed') =>
      render({ ...ready, confirming: true, deleteError: 'fresh-login', freshLink });
    expect(at('sending')).toContain(
      `role="status" aria-busy="true">${escaped(nl['account.delete.freshLoginSending']!)}</p>`,
    );
    expect(at('sent')).toContain(
      `role="status">${escaped(nl['account.delete.freshLoginSent']!).replace(
        '{email}',
        '<bdi>ouder@example.org</bdi>',
      )}</p>`,
    );
    expect(at('rate-limited')).toContain(
      `role="alert">${escaped(nl['auth.login.errorRateLimited']!)}</p>`,
    );
    expect(at('failed')).toContain(`role="alert">${escaped(nl['auth.login.errorFailed']!)}</p>`);
  });

  it('offers no login link for other delete errors', () => {
    const html = render({ ...ready, confirming: true, deleteError: 'failed' });
    expect(html).not.toContain(escaped(nl['account.delete.freshLoginSend']!));
  });

  it.each([
    ['done', 'account.export.done'],
    ['too-large', 'account.export.tooLarge'],
    ['failed', 'account.export.failed'],
  ] as const)('reports a %s download', (download, id) => {
    const html = render({ ...ready, download });
    expect(html).toContain(escaped(nl[id]!.replace('{file}', 'picto-export.zip')));
  });

  it('after deletion says what happened on this and other devices', () => {
    const sent = render({ status: 'deleted', confirmationSent: true });
    expect(sent).toContain(escaped(nl['account.deleted.title']!));
    expect(sent).toContain(escaped(nl['account.deleted.emailSent']!));
    expect(sent).toContain(escaped(nl['account.deleted.otherDevices']!));
    const notSent = render({ status: 'deleted', confirmationSent: false });
    expect(notSent).toContain(escaped(nl['account.deleted.emailNotSent']!));
  });

  it('asks for login without a session', () => {
    expect(render({ status: 'login-required' })).toContain('href="/login"');
  });
});
