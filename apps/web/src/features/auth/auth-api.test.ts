import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAST_CHILD_KEY } from '../routines/last-child';
import {
  fetchMe,
  finishLogin,
  hasNonAsciiLocalPart,
  logOut,
  loginErrorFromSearch,
  lookUpLink,
  requestLink,
  tokenFromHash,
} from './auth-api';

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function fakeFetch(status: number, body: unknown = {}) {
  const calls: Call[] = [];
  const impl = (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const payload = status === 204 ? null : JSON.stringify(body);
    return Promise.resolve(new Response(payload, { status }));
  };
  return { impl: impl as typeof fetch, calls };
}

describe('requestLink', () => {
  it('posts only the email and reports that the link was sent', async () => {
    const { impl, calls } = fakeFetch(200, { status: true });
    expect(await requestLink(' ouder@example.org ', impl)).toBe('sent');
    expect(calls[0]?.url).toBe('/v1/auth/sign-in/magic-link');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ email: 'ouder@example.org' });
  });

  it.each([
    [400, 'invalid-email'],
    [429, 'rate-limited'],
    [500, 'failed'],
    [503, 'failed'],
  ] as const)('maps HTTP %i to %s', async (status, result) => {
    expect(await requestLink('ouder@example.org', fakeFetch(status).impl)).toBe(result);
  });

  it('reports a network failure as failed', async () => {
    const impl = (() => Promise.reject(new TypeError('offline'))) as typeof fetch;
    expect(await requestLink('ouder@example.org', impl)).toBe('failed');
  });

  // S19-5, decided by Johan on 31 Oct 2026: not allowed, blocked before sending.
  it.each(['zoë@example.be', 'ζωή@example.gr', 'Zoë@example.be', ' zoë@bücher.de '])(
    'blocks %s (non-ASCII local part) without sending anything',
    async (email) => {
      const { impl, calls } = fakeFetch(200, { status: true });
      expect(await requestLink(email, impl)).toBe('email-local-part-not-ascii');
      expect(calls).toEqual([]);
    },
  );

  it('still sends user@bücher.de (IDN domain, the API converts it)', async () => {
    const { impl, calls } = fakeFetch(200, { status: true });
    expect(await requestLink('user@bücher.de', impl)).toBe('sent');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ email: 'user@bücher.de' });
  });

  it('maps the API code email-local-part-not-ascii to the same error', async () => {
    const { impl } = fakeFetch(400, { error: 'email-local-part-not-ascii' });
    expect(await requestLink('ouder@example.org', impl)).toBe('email-local-part-not-ascii');
  });
});

describe('hasNonAsciiLocalPart', () => {
  it.each([
    ['zoë@example.be', true],
    ['user@bücher.de', false],
    ['ouder@example.org', false],
    ['zoë', false],
  ])('%s gives %s', (email, expected) => {
    expect(hasNonAsciiLocalPart(email)).toBe(expected);
  });
});

describe('fetchMe', () => {
  it('returns the logged-in parent', async () => {
    const body = { user: { id: 'u1', email: 'ouder@example.org', emailVerified: true } };
    expect(await fetchMe(fakeFetch(200, body).impl)).toEqual({ email: 'ouder@example.org' });
  });

  it('returns null without a login', async () => {
    expect(await fetchMe(fakeFetch(401, { error: 'login-required' }).impl)).toBeNull();
    expect(await fetchMe(fakeFetch(200, { user: null }).impl)).toBeNull();
  });

  it('throws on a malformed answer or a server error', async () => {
    await expect(fetchMe(fakeFetch(200, { user: {} }).impl)).rejects.toThrow();
    await expect(fetchMe(fakeFetch(503).impl)).rejects.toThrow();
  });
});

describe('logOut', () => {
  // A store of its own in every test: Node's own localStorage warns when it has no file.
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('forgets the last used child on this device, also when the request fails', async () => {
    const data = new Map([[LAST_CHILD_KEY, 'c1']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
    const storage = { open: () => Promise.reject(new Error('not used')), delete: async () => true };
    await logOut(fakeFetch(200).impl, storage);
    expect(localStorage.getItem(LAST_CHILD_KEY)).toBeNull();
    data.set(LAST_CHILD_KEY, 'c1');
    await expect(logOut(fakeFetch(500).impl, storage)).rejects.toThrow('HTTP 500');
    expect(localStorage.getItem(LAST_CHILD_KEY)).toBeNull();
  });

  it('posts to the logout route', async () => {
    const { impl, calls } = fakeFetch(204);
    await logOut(impl);
    expect(calls[0]).toMatchObject({ url: '/v1/auth/logout', init: { method: 'POST' } });
  });

  it('throws when the API refuses the logout, so the page can say so', async () => {
    const storage = { open: () => Promise.reject(new Error('not used')), delete: async () => true };
    await expect(logOut(fakeFetch(500).impl, storage)).rejects.toThrow('HTTP 500');
    await expect(logOut(fakeFetch(204).impl, storage)).resolves.toBeUndefined();
  });

  it('clears the PDFs saved on this device, also when the logout request fails (S-25)', async () => {
    const deleted: string[] = [];
    const storage = {
      open: () => Promise.reject(new Error('not used')),
      delete: async (name: string) => (deleted.push(name), true),
    };
    await logOut(fakeFetch(204).impl, storage);
    expect(deleted).toEqual(['picto-saved-pdfs-v1']);
    const failing = (() => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch;
    await expect(logOut(failing, storage)).rejects.toThrow('offline');
    expect(deleted).toHaveLength(2);
  });
});

describe('tokenFromHash', () => {
  it('reads the token from the URL fragment of the mailed link', () => {
    expect(tokenFromHash('#token=AbC123')).toBe('AbC123');
    expect(tokenFromHash('token=AbC123')).toBe('AbC123');
  });

  it.each(['', '#', '#token=', '#other=1'])('returns undefined for %j', (hash) => {
    expect(tokenFromHash(hash)).toBeUndefined();
  });
});

describe('lookUpLink', () => {
  it('posts only the token and returns the address the link is for', async () => {
    const { impl, calls } = fakeFetch(200, { email: 'ouder@example.org' });
    expect(await lookUpLink('tok', impl)).toEqual({ email: 'ouder@example.org' });
    expect(calls[0]?.url).toBe('/v1/auth/magic-link/lookup');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ token: 'tok' });
  });

  it.each([
    [400, 'link-invalid'],
    [429, 'rate-limited'],
    [500, 'failed'],
  ] as const)('maps HTTP %i to %s', async (status, result) => {
    expect(await lookUpLink('tok', fakeFetch(status).impl)).toBe(result);
  });

  it('treats a malformed answer or a network failure as failed', async () => {
    expect(await lookUpLink('tok', fakeFetch(200, {}).impl)).toBe('failed');
    const offline = (() => Promise.reject(new TypeError('offline'))) as typeof fetch;
    expect(await lookUpLink('tok', offline)).toBe('failed');
  });
});

describe('finishLogin', () => {
  it('posts only the token to the verify route', async () => {
    const { impl, calls } = fakeFetch(200, { status: true });
    expect(await finishLogin('tok', impl)).toBe('logged-in');
    expect(calls[0]?.url).toBe('/v1/auth/magic-link/verify');
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ token: 'tok' });
  });

  it.each([
    [400, 'link-invalid'],
    [429, 'rate-limited'],
    [403, 'failed'],
    [500, 'failed'],
  ] as const)('maps HTTP %i to %s', async (status, result) => {
    expect(await finishLogin('tok', fakeFetch(status).impl)).toBe(result);
  });

  it('reports a network failure as failed', async () => {
    const offline = (() => Promise.reject(new TypeError('offline'))) as typeof fetch;
    expect(await finishLogin('tok', offline)).toBe('failed');
  });
});

describe('loginErrorFromSearch', () => {
  it('reads the error the link check redirects with', () => {
    expect(loginErrorFromSearch('?error=INVALID_TOKEN')).toBe('link-invalid');
    expect(loginErrorFromSearch('?error=failed_to_create_session')).toBe('failed');
    expect(loginErrorFromSearch('')).toBeUndefined();
  });
});
