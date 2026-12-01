// HTTP routes for export my data and delete account (S-33, PRV-05). Both need the logged-in
// parent and act on that parent's own account only; both are POSTs from our own web origin
// (a missing Origin is refused, like the child routes). Deletion also needs a fresh login (a
// session created within FRESH_LOGIN_MAX_AGE_MS, S33-9) and the parent to type their own
// email address, the confirmation step of the web page. Answers carry fixed codes; log lines
// carry error names only (ANL-01).
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from './auth-service.js';
import { fromOrigin } from './children-routes.js';
import type { DataRights } from './data-rights.js';
import { normaliseEmailAddress } from './email-address.js';

export const ACCOUNT_BASE_PATH = '/v1/account';
export const ACCOUNT_EXPORT_PATH = `${ACCOUNT_BASE_PATH}/export`;
export const ACCOUNT_DELETE_PATH = `${ACCOUNT_BASE_PATH}/delete`;

export interface AccountRoutesOptions {
  service: AuthService;
  rights: DataRights;
  /** Public origin of the web app (PICTO_PUBLIC_URL). */
  publicUrl: string;
  log: (line: string) => void;
  /** Milliseconds since the epoch; tests pass a fixed clock. */
  now?: () => number;
}

/**
 * Deleting the account needs a login from the last 10 minutes (S33-9): the session's
 * createdAt, which a sliding refresh does not move. Not Better Auth's `freshAge`: that one
 * setting also guards other Better Auth endpoints, which would change with it.
 */
export const FRESH_LOGIN_MAX_AGE_MS = 10 * 60 * 1000;

const LOGIN_REQUIRED = { error: 'login-required' } as const;
const FORBIDDEN_ORIGIN = { error: 'forbidden-origin' } as const;
const FRESH_LOGIN_REQUIRED = { error: 'fresh-login-required' } as const;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const sameAddress = (typed: unknown, stored: string): boolean =>
  typeof typed === 'string' &&
  typed.length <= 320 &&
  normaliseEmailAddress(typed).toLowerCase() === normaliseEmailAddress(stored).toLowerCase();

const errorName = (error: unknown): string => (error instanceof Error ? error.name : 'error');

export function registerAccountRoutes(app: FastifyInstance, options: AccountRoutesOptions): void {
  const { service, rights, log } = options;
  // Call Date.now at check time. A captured Date.now ignores a clock a test fakes afterwards.
  const now = options.now ?? (() => Date.now());
  const origin = new URL(options.publicUrl).origin;

  /** The logged-in parent's session, or undefined after the refusal was sent. */
  const session = async (request: FastifyRequest, reply: FastifyReply) => {
    if (!fromOrigin(request, origin)) {
      await reply.code(403).send(FORBIDDEN_ORIGIN);
      return undefined;
    }
    const current = await service.currentSession(request, reply);
    if (!current) await reply.code(401).send(LOGIN_REQUIRED);
    return current ?? undefined;
  };

  app.post(ACCOUNT_EXPORT_PATH, async (request, reply) => {
    const user = (await session(request, reply))?.user;
    if (!user) return reply;
    let archive: Awaited<ReturnType<DataRights['exportArchive']>>;
    try {
      archive = await rights.exportArchive(user.id);
    } catch (error) {
      log(`accounts: export failed (${errorName(error)})`);
      return reply.code(500).send({ error: 'export-failed' });
    }
    // The session outlived the account (deleted elsewhere): as without login.
    if (archive === null) return reply.code(401).send(LOGIN_REQUIRED);
    if (archive === 'too-large') return reply.code(413).send({ error: 'export-too-large' });
    return (
      reply
        .code(200)
        .header('content-type', 'application/zip')
        .header('content-disposition', 'attachment; filename="picto-export.zip"')
        .header('cache-control', 'private, no-store')
        // Bytes, not objects, with a small buffer: a slow client holds back the next bucket
        // read instead of queueing whole files in memory (S-33 review).
        .send(Readable.from(archive, { objectMode: false, highWaterMark: 64 * 1024 }))
    );
  });

  app.post(ACCOUNT_DELETE_PATH, async (request, reply) => {
    const current = await session(request, reply);
    if (!current) return reply;
    // Checked before the typed address, so an old session gets the same answer either way.
    const createdAtMs = current.createdAt.getTime();
    if (!Number.isFinite(createdAtMs) || now() - createdAtMs >= FRESH_LOGIN_MAX_AGE_MS) {
      return reply.code(403).send(FRESH_LOGIN_REQUIRED);
    }
    const { user } = current;
    const typed = isObject(request.body) ? request.body['confirmEmail'] : undefined;
    if (!sameAddress(typed, user.email)) {
      return reply.code(400).send({ error: 'confirmation-mismatch' });
    }
    let confirmationSent: boolean;
    try {
      ({ confirmationSent } = await rights.deleteAccount(user));
    } catch (error) {
      log(`accounts: account deletion failed (${errorName(error)})`);
      return reply.code(500).send({ error: 'account-delete-failed' });
    }
    // The sessions are gone with the account; this also tells the browser to drop the cookie.
    await service.logOut(request, reply).catch(() => undefined);
    return reply.code(200).header('cache-control', 'no-store').send({
      deleted: true,
      confirmationSent,
    });
  });
}

/** Without login configured every account route answers 503. */
export function registerAccountUnavailable(app: FastifyInstance): void {
  app.all(`${ACCOUNT_BASE_PATH}/*`, (_request, reply) =>
    reply.code(503).send({ error: 'account-unavailable' }),
  );
}
