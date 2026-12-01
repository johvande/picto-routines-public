// AuthService: what other modules use for login (ADR-0083 point 9). It hides Better Auth,
// so option (b) of the ADR could replace it behind the same interface.
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Auth } from './better-auth.js';
import { CLIENT_IP_HEADER } from './settings.js';

export interface AuthUser {
  id: string;
  email: string;
  emailVerified: boolean;
  locale: string;
  createdAt: Date;
  lastLoginAt: Date | null;
}

/** The logged-in parent and when their session was created. */
export interface AuthSession {
  user: AuthUser;
  /**
   * When the login made this session (a magic link or a passkey). A sliding refresh moves
   * the session's expiresAt and updatedAt only, so this is the time of the last real login.
   */
  createdAt: Date;
}

export class LoginRequiredError extends Error {
  override name = 'LoginRequiredError';
  readonly statusCode = 401;
  readonly code = 'login-required';
  constructor() {
    super('login-required');
  }
}

export interface AuthService {
  /**
   * The logged-in parent, or null. With `reply`, a renewed session cookie (sliding
   * expiry) is passed on to the browser.
   */
  currentUser(request: FastifyRequest, reply?: FastifyReply): Promise<AuthUser | null>;
  /** Like currentUser, with the time the session was created (fresh-login checks, S33-9). */
  currentSession(request: FastifyRequest, reply?: FastifyReply): Promise<AuthSession | null>;
  /** Like currentUser, but throws LoginRequiredError (HTTP 401) without a login. */
  requireLogin(request: FastifyRequest, reply?: FastifyReply): Promise<AuthUser>;
  /** Revokes the session on the server and tells the browser to drop the cookie. */
  logOut(request: FastifyRequest, reply: FastifyReply): Promise<void>;
}

/**
 * Headers Better Auth needs from a request: cookies, origin and fetch metadata (its CSRF
 * checks) and the client address. Nothing else from the client is passed on.
 */
export function authHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  const names = [
    'cookie',
    'origin',
    'referer',
    'sec-fetch-site',
    'sec-fetch-mode',
    'sec-fetch-dest',
  ];
  for (const name of names) {
    const value = request.headers[name];
    if (typeof value === 'string') headers.set(name, value);
  }
  headers.set(CLIENT_IP_HEADER, request.ip);
  return headers;
}

export function passSetCookies(from: Headers, reply: FastifyReply | undefined): void {
  const cookies = from.getSetCookie();
  if (reply && cookies.length > 0) reply.header('set-cookie', cookies);
}

const toDate = (value: unknown): Date | null => {
  const date = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;
  return date !== null && Number.isFinite(date.getTime()) ? date : null;
};

function toAuthUser(user: Record<string, unknown>): AuthUser {
  return {
    id: String(user['id']),
    email: String(user['email']),
    emailVerified: user['emailVerified'] === true,
    locale: typeof user['locale'] === 'string' ? user['locale'] : '',
    createdAt: toDate(user['createdAt']) ?? new Date(0),
    lastLoginAt: toDate(user['lastLoginAt']),
  };
}

export function createAuthService(auth: Auth): AuthService {
  const currentSession: AuthService['currentSession'] = async (request, reply) => {
    const { headers, response } = await auth.api.getSession({
      headers: authHeaders(request),
      returnHeaders: true,
    });
    passSetCookies(headers, reply);
    if (!response) return null;
    // Without a readable creation time the session counts as old (fail closed).
    const createdAt = toDate(response.session.createdAt) ?? new Date(0);
    return { user: toAuthUser(response.user), createdAt };
  };
  const currentUser: AuthService['currentUser'] = async (request, reply) =>
    (await currentSession(request, reply))?.user ?? null;

  return {
    currentUser,
    currentSession,
    async requireLogin(request, reply) {
      const user = await currentUser(request, reply);
      if (!user) throw new LoginRequiredError();
      return user;
    },
    async logOut(request, reply) {
      const headers = authHeaders(request);
      // Without a session there is nothing to revoke; still clear the cookie.
      const { headers: out } = await auth.api
        .signOut({ headers, returnHeaders: true })
        .catch(() => ({ headers: new Headers() }));
      passSetCookies(out, reply);
    },
  };
}

/**
 * Fake for tests of other modules: a fixed user, or nobody. The session was created at
 * `sessionCreatedAt`, by default at the moment of each call (a fresh login).
 */
export function createFakeAuthService(
  user: AuthUser | null = null,
  options: { sessionCreatedAt?: Date } = {},
): AuthService {
  return {
    currentUser: () => Promise.resolve(user),
    currentSession: () =>
      Promise.resolve(user ? { user, createdAt: options.sessionCreatedAt ?? new Date() } : null),
    requireLogin: () => (user ? Promise.resolve(user) : Promise.reject(new LoginRequiredError())),
    logOut: () => Promise.resolve(),
  };
}
