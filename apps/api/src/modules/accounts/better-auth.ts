// Better Auth 1.7.14 with the settings of ADR-0083. This module is the only place in the
// API that imports Better Auth (ESLint no-restricted-imports); callers use AuthService.
import { passkey } from '@better-auth/passkey';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { magicLink } from 'better-auth/plugins/magic-link';
import type pg from 'pg';
import type { EmailSender } from './email.js';
import { authLogger } from './log.js';
import { pictoMagicLinkExtras } from './picto-plugin.js';
import {
  AUTH_BASE_PATH,
  AUTH_TABLES,
  CLIENT_IP_HEADER,
  COOKIE_PREFIX,
  DEFAULT_ACCOUNT_LOCALE,
  FINISH_LOGIN_PATH,
  MAGIC_LINK_EXPIRES_IN_SECONDS,
  MAGIC_LINK_RATE_LIMIT,
  SESSION_EXPIRES_IN_SECONDS,
  SESSION_UPDATE_AGE_SECONDS,
} from './settings.js';

/** Rows per table, for the in-memory store used by tests and DB-less dev runs. */
export type MemoryAccountsDatabase = Record<string, Record<string, unknown>[]>;

export type AccountsDatabase =
  { kind: 'postgres'; pool: pg.Pool } | { kind: 'memory'; db: MemoryAccountsDatabase };

export interface AuthOptions {
  database: AccountsDatabase;
  /** From PICTO_AUTH_SECRET; tests pass a fake constant. */
  secret: string;
  /** Public origin of the web app (PICTO_PUBLIC_URL). */
  publicUrl: string;
  emailSender: EmailSender;
  log: (line: string) => void;
}

function finishLoginUrl(publicUrl: URL, token: string): string {
  const url = new URL(FINISH_LOGIN_PATH, publicUrl.origin);
  url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}

export function memoryAccountsDatabase(): MemoryAccountsDatabase {
  return Object.fromEntries(Object.values(AUTH_TABLES).map((t) => [t, []]));
}

export function createAuth(options: AuthOptions) {
  const publicUrl = new URL(options.publicUrl);
  const touchLastLogin = async (userId: string) => {
    const ctx = await auth.$context;
    await ctx.internalAdapter.updateUser(userId, { lastLoginAt: new Date() });
  };

  const auth = betterAuth({
    appName: 'picto-routines',
    baseURL: publicUrl.origin,
    basePath: AUTH_BASE_PATH,
    secret: options.secret,
    database:
      options.database.kind === 'postgres'
        ? options.database.pool
        : // The memory adapter's row type is `any[]`; our rows are plain records.
          memoryAdapter(options.database.db),
    trustedOrigins: [publicUrl.origin],
    // Point 8: no calls to outside services. loadConfig also refuses any value of
    // BETTER_AUTH_TELEMETRY and BETTER_AUTH_TELEMETRY_ENDPOINT.
    telemetry: { enabled: false },
    logger: authLogger(options.log),

    // Point 4: no passwords and no social login.
    emailAndPassword: { enabled: false },
    socialProviders: {},

    user: {
      modelName: AUTH_TABLES.user,
      // A7: no self-service email change. Account deletion is S-33.
      changeEmail: { enabled: false },
      deleteUser: { enabled: false },
      additionalFields: {
        locale: { type: 'string', required: false, input: false },
        lastLoginAt: { type: 'date', required: false, input: false },
      },
    },
    session: {
      modelName: AUTH_TABLES.session,
      expiresIn: SESSION_EXPIRES_IN_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
      // Every request checks the database, so logout takes effect at once.
      cookieCache: { enabled: false },
    },
    account: {
      modelName: AUTH_TABLES.account,
      accountLinking: { enabled: false },
    },
    verification: { modelName: AUTH_TABLES.verification },

    rateLimit: { enabled: true, storage: 'memory' },
    advanced: {
      cookiePrefix: COOKIE_PREFIX,
      useSecureCookies: true,
      defaultCookieAttributes: { httpOnly: true, secure: true, sameSite: 'lax' },
      // The address is used in memory for rate limits only, never stored (A3).
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      disableOriginCheck: false,
      disableCSRFCheck: false,
    },

    databaseHooks: {
      user: {
        create: {
          // Point 6: the name stays empty and no image is kept, whatever a client sends.
          before: (user) =>
            Promise.resolve({
              data: { ...user, name: '', image: null, locale: DEFAULT_ACCOUNT_LOCALE },
            }),
        },
      },
      session: {
        create: {
          // A3: no IP address or user agent on sessions.
          before: (session) =>
            Promise.resolve({ data: { ...session, ipAddress: null, userAgent: null } }),
          // Point 7: last login feeds the 12-month inactivity purge.
          after: (session) => touchLastLogin(session.userId),
        },
        update: {
          // A sliding session is refreshed at most once a day (updateAge) while the parent
          // uses the app; that counts as a login too, or the purge would hit active parents.
          after: (session) =>
            typeof session.userId === 'string' ? touchLastLogin(session.userId) : Promise.resolve(),
        },
      },
    },

    plugins: [
      magicLink({
        expiresIn: MAGIC_LINK_EXPIRES_IN_SECONDS,
        storeToken: 'hashed',
        rateLimit: { ...MAGIC_LINK_RATE_LIMIT },
        // A6: open sign-up; the account is created when the link is used.
        disableSignUp: false,
        // The mail links to the web finish page, not to the API check (FINISH_LOGIN_PATH).
        sendMagicLink: ({ email, token }) =>
          options.emailSender.sendMagicLink({
            to: email,
            url: finishLoginUrl(publicUrl, token),
            locale: DEFAULT_ACCOUNT_LOCALE,
          }),
      }),
      pictoMagicLinkExtras(),
      passkey({
        rpID: publicUrl.hostname,
        rpName: 'picto-routines',
        origin: publicUrl.origin,
        // Point 3: only a logged-in parent can add a passkey; no passkey-first accounts.
        registration: { requireSession: true },
        schema: { passkey: { modelName: AUTH_TABLES.passkey } },
      }),
    ],
  });
  return auth;
}

export type Auth = ReturnType<typeof createAuth>;
