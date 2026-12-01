// Login settings from ADR-0083. Each one has a test in auth.test.ts or pg-auth.test.ts.

/** Point 1 and A1: magic links expire after 15 minutes. */
export const MAGIC_LINK_EXPIRES_IN_SECONDS = 15 * 60;

/** Point 1: requesting, looking up and verifying a link, each per client address. */
export const MAGIC_LINK_RATE_LIMIT = { window: 60, max: 5 } as const;

/**
 * Web page the mailed link opens, with the token in the URL fragment (`#token=...`), so the
 * token never reaches a server log. The page consumes it only by a POST from a button, so a
 * mail prefetcher that follows the link does not burn it.
 */
export const FINISH_LOGIN_PATH = '/login/finish';

/** Point 5 and A2: 30 days, extended at most once a day while the parent uses the app. */
export const SESSION_EXPIRES_IN_SECONDS = 30 * 24 * 60 * 60;
export const SESSION_UPDATE_AGE_SECONDS = 24 * 60 * 60;

/** Routes are served under the API's /v1 prefix; the web app proxies /v1 in dev. */
export const AUTH_BASE_PATH = '/v1/auth';

/** Cookie names start with `__Secure-picto.` (Secure cookies, point 5). */
export const COOKIE_PREFIX = 'picto';

/**
 * Header that carries the client address from Fastify (`request.ip`, which follows the
 * server's trustProxy setting) to the rate limiter. Any value the client sends is replaced.
 */
export const CLIENT_IP_HEADER = 'x-picto-client-ip';

/** Language of a new account until the parent picks one (settings stories). */
export const DEFAULT_ACCOUNT_LOCALE = 'nl-BE';

/** Better Auth models and the tables of the accounts module that hold them. */
export const AUTH_TABLES = {
  user: 'auth_user',
  session: 'auth_session',
  account: 'auth_account',
  verification: 'auth_verification',
  passkey: 'auth_passkey',
} as const;
