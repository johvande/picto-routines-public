// Client for the login routes of the API accounts module (S-19). Answers are checked here,
// at the boundary. The session lives in an httpOnly cookie; the page never sees a token.
import { forgetLastChild } from '../routines/last-child';
import { clearSavedPdfs, deviceCaches, type CacheStorageLike } from '../saved/saved-pdfs';

export type LinkRequestResult =
  'sent' | 'invalid-email' | 'email-local-part-not-ascii' | 'rate-limited' | 'failed';
export type LoginError =
  'invalid-email' | 'email-local-part-not-ascii' | 'rate-limited' | 'link-invalid' | 'failed';

/**
 * True when the part before the last `@` has a character outside ASCII (`zoë@example.be`).
 * Such addresses are not allowed (S19-5, decided by Johan on 31 Oct 2026); the API refuses
 * them with `email-local-part-not-ascii`. IDN domains (`user@bücher.de`) are fine.
 */
export function hasNonAsciiLocalPart(email: string): boolean {
  const at = email.lastIndexOf('@');
  return at > 0 && [...email.slice(0, at)].some((ch) => (ch.codePointAt(0) ?? 0) > 0x7f);
}

export interface Me {
  email: string;
}

/**
 * The session as the page knows it. `loading` until /me answers; `in` and `out` when it
 * did; `unknown` when it failed (offline or a server error), so nothing about the session
 * is known.
 */
export type SessionState =
  { status: 'loading' } | { status: 'in'; me: Me } | { status: 'out' } | { status: 'unknown' };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export async function requestLink(
  email: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LinkRequestResult> {
  const address = email.trim();
  // Blocked here, before anything is sent (S19-5).
  if (hasNonAsciiLocalPart(address)) return 'email-local-part-not-ascii';
  try {
    const res = await fetchImpl('/v1/auth/sign-in/magic-link', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ email: address }),
    });
    if (res.ok) return 'sent';
    if (res.status === 400) {
      const body: unknown = await res.json().catch(() => undefined);
      return isObject(body) && body['error'] === 'email-local-part-not-ascii'
        ? 'email-local-part-not-ascii'
        : 'invalid-email';
    }
    if (res.status === 429) return 'rate-limited';
    return 'failed';
  } catch {
    return 'failed';
  }
}

/** The logged-in parent, or null without a login. */
export async function fetchMe(fetchImpl: typeof fetch = fetch): Promise<Me | null> {
  const res = await fetchImpl('/v1/auth/me', { headers: { accept: 'application/json' } });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`auth: HTTP ${res.status}`);
  const body: unknown = await res.json();
  const user = isObject(body) ? body['user'] : undefined;
  // Logged out is `{ user: null }` (200). A 401 would make Chrome ask for the staging
  // basic-auth password again.
  if (user === null || user === undefined) return null;
  if (!isObject(user) || typeof user['email'] !== 'string') {
    throw new Error('auth: malformed response');
  }
  return { email: user['email'] };
}

/**
 * Logs out and drops the PDFs (S-25) and the last used child kept on this device, first, so
 * they go even when the request fails: the next person on this device does not see them
 * (privacy-requirements, Logout). Throws when the request fails or the API refuses it: the
 * session may still be there, and the page must say so.
 */
export async function logOut(
  fetchImpl: typeof fetch = fetch,
  storage: CacheStorageLike | undefined = deviceCaches(),
): Promise<void> {
  await clearSavedPdfs(storage).catch(() => undefined);
  forgetLastChild();
  const res = await fetchImpl('/v1/auth/logout', { method: 'POST' });
  if (!res.ok) throw new Error(`auth: HTTP ${res.status}`);
}

/** The token of a mailed link: it sits in the URL fragment, so it never reaches a server. */
export function tokenFromHash(hash: string): string | undefined {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return token ? token : undefined;
}

export type LinkError = 'link-invalid' | 'rate-limited' | 'failed';

const linkError = (status: number): LinkError =>
  status === 400 ? 'link-invalid' : status === 429 ? 'rate-limited' : 'failed';

const postToken = (path: string, token: string, fetchImpl: typeof fetch) =>
  fetchImpl(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ token }),
  });

/** Which address a link is for. Does not use the link. */
export async function lookUpLink(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ email: string } | LinkError> {
  try {
    const res = await postToken('/v1/auth/magic-link/lookup', token, fetchImpl);
    if (!res.ok) return linkError(res.status);
    const body: unknown = await res.json();
    const email = isObject(body) ? body['email'] : undefined;
    return typeof email === 'string' ? { email } : 'failed';
  } catch {
    return 'failed';
  }
}

/** Uses the link (once): the API sets the session cookie. */
export async function finishLogin(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<'logged-in' | LinkError> {
  try {
    const res = await postToken('/v1/auth/magic-link/verify', token, fetchImpl);
    return res.ok ? 'logged-in' : linkError(res.status);
  } catch {
    return 'failed';
  }
}

/** The error the magic link check redirects to /login with, if any. */
export function loginErrorFromSearch(search: string): LoginError | undefined {
  const error = new URLSearchParams(search).get('error');
  if (!error) return undefined;
  return error === 'INVALID_TOKEN' ? 'link-invalid' : 'failed';
}
