import { describe, expect, it } from 'vitest';
import { addPasskey, signInWithPasskey, type PasskeyBrowser } from './webauthn';

function fakeFetch(responses: Record<string, [number, unknown]>) {
  const calls: { url: string; body: unknown }[] = [];
  const impl = (url: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(url)}`;
    calls.push({ url: key, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const [status, body] = responses[key] ?? [404, {}];
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
  return { impl: impl as typeof fetch, calls };
}

function fakeBrowser(result: unknown = { id: 'cred-1' }): PasskeyBrowser & { seen: unknown[] } {
  const seen: unknown[] = [];
  const credential = (options: unknown) => {
    seen.push(options);
    return Promise.resolve(result === null ? null : { toJSON: () => result });
  };
  return {
    seen,
    create: credential,
    get: credential,
    parseCreationOptions: (json) => ({ parsed: 'creation', json }) as never,
    parseRequestOptions: (json) => ({ parsed: 'request', json }) as never,
  };
}

describe('addPasskey', () => {
  it('runs the registration ceremony and sends the credential to the API', async () => {
    const { impl, calls } = fakeFetch({
      'GET /v1/auth/passkey/generate-register-options': [200, { challenge: 'c1' }],
      'POST /v1/auth/passkey/verify-registration': [200, {}],
    });
    const browser = fakeBrowser({ id: 'cred-1' });
    expect(await addPasskey(browser, impl)).toBe(true);
    expect(browser.seen[0]).toEqual({
      publicKey: { parsed: 'creation', json: { challenge: 'c1' } },
    });
    expect(calls[1]?.body).toEqual({ response: { id: 'cred-1' } });
  });

  it('fails without a login or when the browser gives no credential', async () => {
    const noLogin = fakeFetch({ 'GET /v1/auth/passkey/generate-register-options': [401, {}] });
    expect(await addPasskey(fakeBrowser(), noLogin.impl)).toBe(false);
    const ok = fakeFetch({ 'GET /v1/auth/passkey/generate-register-options': [200, {}] });
    expect(await addPasskey(fakeBrowser(null), ok.impl)).toBe(false);
  });

  it('fails when the person cancels the browser dialog', async () => {
    const { impl } = fakeFetch({ 'GET /v1/auth/passkey/generate-register-options': [200, {}] });
    const browser = fakeBrowser();
    browser.create = () => Promise.reject(new DOMException('cancelled', 'NotAllowedError'));
    expect(await addPasskey(browser, impl)).toBe(false);
  });
});

describe('signInWithPasskey', () => {
  it('runs the authentication ceremony', async () => {
    const { impl, calls } = fakeFetch({
      'GET /v1/auth/passkey/generate-authenticate-options': [200, { challenge: 'c2' }],
      'POST /v1/auth/passkey/verify-authentication': [200, { status: true }],
    });
    expect(await signInWithPasskey(fakeBrowser({ id: 'cred-2' }), impl)).toBe(true);
    expect(calls[1]?.body).toEqual({ response: { id: 'cred-2' } });
  });

  it('fails for an unknown passkey', async () => {
    const { impl } = fakeFetch({
      'GET /v1/auth/passkey/generate-authenticate-options': [200, {}],
      'POST /v1/auth/passkey/verify-authentication': [401, {}],
    });
    expect(await signInWithPasskey(fakeBrowser(), impl)).toBe(false);
  });
});
