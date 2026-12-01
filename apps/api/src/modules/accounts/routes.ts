// HTTP routes of the accounts module. Only the login flows S-19 needs are passed on to
// Better Auth, from an allowlist; every other Better Auth endpoint (passwords, social
// login, profile and email changes) is not reachable and answers 404.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authHeaders, type AuthService } from './auth-service.js';
import type { Auth } from './better-auth.js';
import { hasNonAsciiLocalPart, normaliseEmailAddress } from './email-address.js';
import { LOOKUP_PATH } from './picto-plugin.js';
import { AUTH_BASE_PATH } from './settings.js';

interface Forward {
  method: 'GET' | 'POST';
  /** Path below AUTH_BASE_PATH. */
  path: string;
  query?: Record<string, string>;
  body?: unknown;
}

/**
 * Fixed callbacks for Better Auth's link check. They are never followed by a browser: the
 * verify route reads the redirect to tell success (no `error` parameter) from failure. A
 * callback is always set, since without one Better Auth answers with the session token.
 */
const LINK_CALLBACKS = {
  callbackURL: '/',
  newUserCallbackURL: '/',
  errorCallbackURL: '/login',
} as const;

const INVALID_TOKEN = { error: 'invalid-token' } as const;
const FORBIDDEN_ORIGIN = { error: 'forbidden-origin' } as const;
const LOGIN_FAILED = { error: 'login-failed' } as const;

/** Response headers that may reach the browser. */
const PASSED_HEADERS = ['content-type', 'location', 'x-retry-after'] as const;

async function forward(
  auth: Auth,
  publicUrl: string,
  request: FastifyRequest,
  { method, path, query, body }: Forward,
): Promise<Response> {
  const url = new URL(`${AUTH_BASE_PATH}${path}`, publicUrl);
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
  const headers = authHeaders(request);
  if (body !== undefined) headers.set('content-type', 'application/json');
  return auth.handler(
    new Request(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

async function send(reply: FastifyReply, res: Response, body?: unknown): Promise<FastifyReply> {
  reply.code(res.status);
  for (const name of PASSED_HEADERS) {
    const value = res.headers.get(name);
    if (value !== null) reply.header(name, value);
  }
  const cookies = res.headers.getSetCookie();
  if (cookies.length > 0) reply.header('set-cookie', cookies);
  if (body !== undefined) return reply.send(body);
  return reply.send(await res.text());
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Only `authenticatorAttachment` is passed on from the registration options query. */
function attachmentQuery(raw: unknown): Record<string, string> {
  const value = isObject(raw) ? raw['authenticatorAttachment'] : undefined;
  return value === 'platform' || value === 'cross-platform'
    ? { authenticatorAttachment: value }
    : {};
}

export function registerAuthRoutes(
  app: FastifyInstance,
  auth: Auth,
  service: AuthService,
  publicUrl: string,
): void {
  const base = AUTH_BASE_PATH;
  const origin = new URL(publicUrl).origin;
  const pass = (request: FastifyRequest, f: Forward) => forward(auth, publicUrl, request, f);

  // Request a link. Only the email is taken from the client; callbacks are fixed, and no
  // name or metadata is stored (point 6). The domain goes to punycode first (S19-5).
  // The answer is the same for known and unknown addresses (point 2).
  app.post(`${base}/sign-in/magic-link`, async (request, reply) => {
    const raw = isObject(request.body) ? request.body['email'] : undefined;
    const email = typeof raw === 'string' ? normaliseEmailAddress(raw) : '';
    if (email === '' || email.length > 254) {
      return reply.code(400).send({ error: 'invalid-email' });
    }
    // Stable code (S19-5, i18n-guide.md): the web app shows why the address is refused.
    if (hasNonAsciiLocalPart(email)) {
      return reply.code(400).send({ error: 'email-local-part-not-ascii' });
    }
    const res = await pass(request, {
      method: 'POST',
      path: '/sign-in/magic-link',
      body: { email, ...LINK_CALLBACKS },
    });
    if (res.status === 400) return reply.code(400).send({ error: 'invalid-email' });
    if (res.ok) return send(reply, res, { status: true });
    return send(reply, res);
  });

  // The mailed link opens the web finish page (FINISH_LOGIN_PATH). There is deliberately no
  // GET route that uses a token: mail prefetchers follow links and would burn it. The page
  // shows the address (lookup) and uses the link only by a POST from its button (verify).
  // Both need the request to come from our own web origin (no login CSRF).
  const tokenFrom = (request: FastifyRequest) => {
    const token = isObject(request.body) ? request.body['token'] : undefined;
    return typeof token === 'string' && token !== '' && token.length <= 200 ? token : undefined;
  };

  app.post(`${base}/magic-link/lookup`, async (request, reply) => {
    if (request.headers.origin !== origin) return reply.code(403).send(FORBIDDEN_ORIGIN);
    const token = tokenFrom(request);
    if (!token) return reply.code(400).send(INVALID_TOKEN);
    const res = await pass(request, { method: 'POST', path: LOOKUP_PATH, body: { token } });
    if (res.status === 429) return send(reply, res);
    if (res.status === 400) return reply.code(400).send(INVALID_TOKEN);
    if (!res.ok) return reply.code(500).send(LOGIN_FAILED);
    const body = (await res.json()) as unknown;
    const email = isObject(body) ? body['email'] : undefined;
    if (typeof email !== 'string') return reply.code(400).send(INVALID_TOKEN);
    return send(reply, res, { email });
  });

  // Use a link. Better Auth's check is a GET with redirects; it is called from here only,
  // with fixed callbacks, and its redirect becomes a JSON answer. The session token never
  // reaches the browser except as the httpOnly cookie.
  app.post(`${base}/magic-link/verify`, async (request, reply) => {
    if (request.headers.origin !== origin) return reply.code(403).send(FORBIDDEN_ORIGIN);
    const token = tokenFrom(request);
    if (!token) return reply.code(400).send(INVALID_TOKEN);
    const res = await pass(request, {
      method: 'GET',
      path: '/magic-link/verify',
      query: { token, ...LINK_CALLBACKS },
    });
    if (res.status === 429) return send(reply, res);
    const location = res.headers.get('location');
    // Anything but a redirect is a fault on our side, not a used or wrong link.
    if (res.status !== 302 || location === null) return reply.code(500).send(LOGIN_FAILED);
    if (new URL(location, origin).searchParams.has('error')) {
      return reply.code(400).send(INVALID_TOKEN);
    }
    reply.code(200);
    const cookies = res.headers.getSetCookie();
    if (cookies.length > 0) reply.header('set-cookie', cookies);
    return reply.send({ status: true });
  });

  app.get(`${base}/me`, async (request, reply) => {
    const user = await service.currentUser(request, reply);
    // Logged out is 200 with user null, not 401. A 401 on this origin makes Chrome drop
    // the staging basic-auth password and ask again (the dialog after Uitloggen).
    reply.header('cache-control', 'no-store');
    if (!user) return reply.code(200).send({ user: null });
    return reply.send({
      user: {
        id: user.id,
        email: user.email,
        emailVerified: user.emailVerified,
        locale: user.locale,
        lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      },
    });
  });

  app.post(`${base}/logout`, async (request, reply) => {
    // AuthService.logOut does not go through Better Auth's origin check; do it here.
    const from = request.headers.origin;
    if (from !== undefined && from !== origin) return reply.code(403).send(FORBIDDEN_ORIGIN);
    await service.logOut(request, reply);
    return reply.code(204).send();
  });

  // Passkeys (point 3). Registration needs a fresh session (Better Auth freshAge, 1 day).
  app.get(`${base}/passkey/generate-register-options`, async (request, reply) =>
    send(
      reply,
      await pass(request, {
        method: 'GET',
        path: '/passkey/generate-register-options',
        query: attachmentQuery(request.query),
      }),
    ),
  );

  app.post(`${base}/passkey/verify-registration`, async (request, reply) => {
    const body = isObject(request.body) ? request.body : {};
    const name = typeof body['name'] === 'string' ? body['name'].slice(0, 100) : undefined;
    const res = await pass(request, {
      method: 'POST',
      path: '/passkey/verify-registration',
      body: { response: body['response'], ...(name ? { name } : {}) },
    });
    // The stored record (public key, counter) stays on the server.
    return send(reply, res, res.ok ? { status: true } : undefined);
  });

  app.get(`${base}/passkey/generate-authenticate-options`, async (request, reply) =>
    send(
      reply,
      await pass(request, { method: 'GET', path: '/passkey/generate-authenticate-options' }),
    ),
  );

  app.post(`${base}/passkey/verify-authentication`, async (request, reply) => {
    const body = isObject(request.body) ? request.body : {};
    const res = await pass(request, {
      method: 'POST',
      path: '/passkey/verify-authentication',
      body: { response: body['response'] },
    });
    // The session and user records stay on the server; the cookie is the login.
    return send(reply, res, res.ok ? { status: true } : undefined);
  });

  // Passkeys of the logged-in parent, without public keys or counters.
  app.get(`${base}/passkey/list-user-passkeys`, async (request, reply) => {
    const res = await pass(request, { method: 'GET', path: '/passkey/list-user-passkeys' });
    if (!res.ok) return send(reply, res);
    const items = (await res.json()) as unknown;
    const list = Array.isArray(items) ? items.filter(isObject) : [];
    return send(
      reply,
      res,
      list.map((p) => ({
        id: p['id'],
        name: p['name'] ?? null,
        createdAt: p['createdAt'] ?? null,
        deviceType: p['deviceType'],
        backedUp: p['backedUp'],
      })),
    );
  });

  app.post(`${base}/passkey/delete-passkey`, async (request, reply) => {
    const id = isObject(request.body) ? request.body['id'] : undefined;
    if (typeof id !== 'string') return reply.code(400).send({ error: 'invalid-request' });
    return send(
      reply,
      await pass(request, { method: 'POST', path: '/passkey/delete-passkey', body: { id } }),
    );
  });
}

/** Without login configured (no secret or no database) every auth route answers 503. */
export function registerAuthUnavailable(app: FastifyInstance): void {
  app.all(`${AUTH_BASE_PATH}/*`, (_request, reply) =>
    reply.code(503).send({ error: 'login-unavailable' }),
  );
}
