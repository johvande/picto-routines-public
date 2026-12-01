import { getMessages } from '@picto/i18n';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18nProvider } from '../../I18nProvider';
import { titleTag } from '../../test-support/titles';
import {
  FinishLoginPage,
  FinishLoginView,
  confirmFinishLogin,
  loadFinishLogin,
  type FinishLoginState,
} from './FinishLoginPage';

const locales = [
  ['nl-BE', getMessages('nl-BE')],
  ['en-IE', getMessages('en-IE')],
] as const;

const render = (state: FinishLoginState, locale = 'nl-BE') =>
  renderToStaticMarkup(
    <I18nProvider locale={locale}>
      <FinishLoginView state={state} onConfirm={() => {}} />
    </I18nProvider>,
  );

describe.each(locales)('FinishLoginView (%s)', (locale, m) => {
  it.each([
    [{ status: 'loading' }],
    [{ status: 'ready', email: 'ouder@example.org' }],
    [{ status: 'done' }],
    [{ status: 'error', error: 'link-invalid' }],
  ] as const)('%j has the finish-login page title', (state) => {
    expect(render(state, locale)).toContain(titleTag(m, 'documentTitle.loginFinish'));
  });

  it('shows the address the link is for and a log-in button', () => {
    const html = render({ status: 'ready', email: 'ouder@example.org' }, locale);
    expect(html).toContain(`<h1>${m['auth.finish.title']}</h1>`);
    expect(html).toContain('ouder@example.org');
    expect(html).toMatch(new RegExp(`<button type="button">${m['auth.finish.submit']}</button>`));
  });

  it('disables the button while the link is being used', () => {
    const html = render({ status: 'busy', email: 'ouder@example.org' }, locale);
    expect(html).toMatch(/<button type="button" disabled=""/);
    expect(html).toContain('aria-busy="true"');
  });

  it('confirms the login with a link to the start', () => {
    const html = render({ status: 'done' }, locale);
    expect(html).toContain('role="status"');
    expect(html).toContain(m['auth.finish.done']);
    expect(html).toContain(`<a class="button-secondary" href="/">${m['auth.back']}</a>`);
    expect(html).not.toContain('<button');
  });

  it.each([
    ['link-invalid', 'auth.finish.errorLinkInvalid'],
    ['rate-limited', 'auth.login.errorRateLimited'],
    ['failed', 'auth.login.errorFailed'],
  ] as const)('shows the %s error with a link to request a new one', (error, key) => {
    const html = render({ status: 'error', error }, locale);
    expect(html).toContain('role="alert"');
    expect(html).toContain(m[key]);
    expect(html).toContain(`<a href="/login">${m['auth.finish.requestNew']}</a>`);
    expect(html).not.toContain('<button');
  });

  it('shows a loading state first', () => {
    expect(render({ status: 'loading' }, locale)).toContain(m['auth.login.loading']);
  });
});

function recordingFetch(status: number, body: unknown) {
  const urls: string[] = [];
  const impl = ((url: RequestInfo | URL) => {
    urls.push(String(url));
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  }) as typeof fetch;
  return { impl, urls };
}

describe('loadFinishLogin (opening the page)', () => {
  it('only looks the link up and never uses it', async () => {
    const { impl, urls } = recordingFetch(200, { email: 'ouder@example.org' });
    expect(await loadFinishLogin('tok', impl)).toEqual({
      status: 'ready',
      email: 'ouder@example.org',
    });
    expect(urls).toEqual(['/v1/auth/magic-link/lookup']);
  });

  it('shows the invalid-link error for a link the API does not know', async () => {
    const { impl } = recordingFetch(400, { error: 'invalid-token' });
    expect(await loadFinishLogin('tok', impl)).toEqual({ status: 'error', error: 'link-invalid' });
  });

  it('calls nothing without a token', async () => {
    const { impl, urls } = recordingFetch(200, {});
    expect(await loadFinishLogin(undefined, impl)).toEqual({
      status: 'error',
      error: 'link-invalid',
    });
    expect(urls).toEqual([]);
  });
});

describe('confirmFinishLogin (pressing the button)', () => {
  it('uses the link once the address is shown', async () => {
    const { impl, urls } = recordingFetch(200, { status: true });
    const ready = { status: 'ready', email: 'ouder@example.org' } as const;
    expect(await confirmFinishLogin('tok', ready, impl)).toEqual({ status: 'done' });
    expect(urls).toEqual(['/v1/auth/magic-link/verify']);
  });

  it.each([
    { status: 'loading' },
    { status: 'busy', email: 'a@b.be' },
    { status: 'done' },
  ] as const)('does nothing in the %o state', async (state) => {
    const { impl, urls } = recordingFetch(200, { status: true });
    expect(await confirmFinishLogin('tok', state, impl)).toBeUndefined();
    expect(urls).toEqual([]);
  });

  it('shows the error the API gives', async () => {
    const { impl } = recordingFetch(429, {});
    const ready = { status: 'ready', email: 'ouder@example.org' } as const;
    expect(await confirmFinishLogin('tok', ready, impl)).toEqual({
      status: 'error',
      error: 'rate-limited',
    });
  });
});

describe('FinishLoginPage', () => {
  it('starts in the loading state with a token', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <FinishLoginPage hash="#token=abc" fetchImpl={() => new Promise<Response>(() => {})} />
      </I18nProvider>,
    );
    expect(html).toContain(getMessages('nl-BE')['auth.login.loading']);
  });

  it('shows the invalid-link error without a token in the fragment', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <FinishLoginPage
          hash=""
          fetchImpl={(() => Promise.reject(new Error('no'))) as typeof fetch}
        />
      </I18nProvider>,
    );
    expect(html).toContain(getMessages('nl-BE')['auth.finish.errorLinkInvalid']);
  });
});
