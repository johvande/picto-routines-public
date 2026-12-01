// HTTP routes for child profiles and the routine consent gate (S-20). Every route needs the
// logged-in parent (AuthService) and only ever sees that parent's children: another parent's
// child answers 404, like an unknown one. State changes must carry our own web origin in the
// Origin header; a missing header is refused.
// Nothing here logs: nicknames are child data (ANL-01).
import type {
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  preHandlerAsyncHookHandler,
} from 'fastify';
import type { AuthService, AuthUser } from './auth-service.js';
import {
  CHILD_CONSENT_WORDING_VERSION,
  ChildNotFoundError,
  ConsentRequiredError,
  isConsentLocale,
  parseNewChildProfile,
  requireRoutineConsent,
  type ChildProfile,
  type ChildProfileStore,
  type ConsentLocale,
} from './children.js';

export const CHILDREN_BASE_PATH = '/v1/children';

export interface ChildRoutesOptions {
  service: AuthService;
  store: ChildProfileStore;
  /** Public origin of the web app (PICTO_PUBLIC_URL). */
  publicUrl: string;
  /**
   * The child's photo files in the private bucket (S-26) are deleted before the child; the
   * photo records go with the child (ON DELETE CASCADE).
   */
  photos?: { deleteChildFiles(key: { accountId: string; childId: string }): Promise<void> };
  /** The child's stored PDFs in the private bucket (S-25), deleted like the photo files. */
  pdfs?: { deleteChildFiles(key: { accountId: string; childId: string }): Promise<void> };
}

const LOGIN_REQUIRED = { error: 'login-required' } as const;
const NOT_FOUND = { error: 'child-not-found' } as const;
const FORBIDDEN_ORIGIN = { error: 'forbidden-origin' } as const;
const INVALID_CHILD = { error: 'invalid-child' } as const;
/** PostgreSQL check_violation. */
const CHECK_VIOLATION = '23514';

/** The child as the web app sees it. */
function childJson(child: ChildProfile) {
  return {
    id: child.id,
    nickname: child.nickname,
    ageBand: child.ageBand,
    consent: { given: child.consentGiven, wordingVersion: CHILD_CONSENT_WORDING_VERSION },
  };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** `{ wordingVersion, locale }` and nothing else, or undefined. */
function consentInput(body: unknown): { version: string; locale: ConsentLocale } | undefined {
  if (!isObject(body) || Object.keys(body).length !== 2) return undefined;
  const version = body['wordingVersion'];
  const locale = body['locale'];
  if (typeof version !== 'string' || version === '' || !isConsentLocale(locale)) return undefined;
  return { version, locale };
}

/**
 * True when the request comes from our own web origin. Browsers send Origin on every POST
 * and DELETE, so a missing header is refused too (CSRF, and no state change from tools that
 * leave it out).
 */
export const fromOrigin = (request: FastifyRequest, origin: string): boolean =>
  request.headers.origin === origin;

const childIdOf = (request: FastifyRequest): string => {
  const params = request.params;
  const id = isObject(params) ? params['childId'] : undefined;
  return typeof id === 'string' ? id : '';
};

export function registerChildRoutes(app: FastifyInstance, options: ChildRoutesOptions): void {
  const { service, store } = options;
  const origin = new URL(options.publicUrl).origin;
  const base = CHILDREN_BASE_PATH;

  /** The parent, or undefined after answering 401 (or 403 for a foreign or missing origin). */
  const parent = async (
    request: FastifyRequest,
    reply: FastifyReply,
    { changes = false } = {},
  ): Promise<AuthUser | undefined> => {
    if (changes && !fromOrigin(request, origin)) {
      await reply.code(403).send(FORBIDDEN_ORIGIN);
      return undefined;
    }
    const user = await service.currentUser(request, reply);
    if (!user) await reply.code(401).send(LOGIN_REQUIRED);
    return user ?? undefined;
  };

  app.get(base, async (request, reply) => {
    const user = await parent(request, reply);
    if (!user) return reply;
    return reply.send({ children: (await store.list(user.id)).map(childJson) });
  });

  app.post(base, async (request, reply) => {
    const user = await parent(request, reply, { changes: true });
    if (!user) return reply;
    const input = parseNewChildProfile(request.body);
    if (!input) return reply.code(400).send(INVALID_CHILD);
    try {
      return reply.code(201).send({ child: childJson(await store.create(user.id, input)) });
    } catch (error) {
      // A database check refused the data the API let through: still the parent's input.
      if ((error as { code?: unknown } | null)?.code === CHECK_VIOLATION) {
        return reply.code(400).send(INVALID_CHILD);
      }
      throw error;
    }
  });

  app.get(`${base}/:childId`, async (request, reply) => {
    const user = await parent(request, reply);
    if (!user) return reply;
    const child = await store.get(user.id, childIdOf(request));
    return child ? reply.send({ child: childJson(child) }) : reply.code(404).send(NOT_FOUND);
  });

  app.delete(`${base}/:childId`, async (request, reply) => {
    const user = await parent(request, reply, { changes: true });
    if (!user) return reply;
    const childId = childIdOf(request);
    if (options.photos || options.pdfs) {
      if (!(await store.get(user.id, childId))) return reply.code(404).send(NOT_FOUND);
      // Files first: a failed bucket delete keeps the child, so the parent can try again and
      // no photo or PDF stays behind without a record (PRV-05).
      try {
        await options.photos?.deleteChildFiles({ accountId: user.id, childId });
        await options.pdfs?.deleteChildFiles({ accountId: user.id, childId });
      } catch {
        return reply.code(500).send({ error: 'delete-failed' });
      }
    }
    const removed = await store.remove(user.id, childId);
    return removed ? reply.code(204).send() : reply.code(404).send(NOT_FOUND);
  });

  // Explicit consent before the first routine for the child (PRV-02). The web app sends the
  // wording version it showed and its language ('nl' or 'en'); consent to any other wording
  // is refused, so a stored consent always names the text the parent saw.
  app.post(`${base}/:childId/consent`, async (request, reply) => {
    const user = await parent(request, reply, { changes: true });
    if (!user) return reply;
    const input = consentInput(request.body);
    if (input === undefined) return reply.code(400).send({ error: 'invalid-consent' });
    if (input.version !== CHILD_CONSENT_WORDING_VERSION) {
      return reply.code(409).send({
        error: 'consent-wording-outdated',
        wordingVersion: CHILD_CONSENT_WORDING_VERSION,
      });
    }
    const consent = await store.recordConsent(
      user.id,
      childIdOf(request),
      input.version,
      input.locale,
    );
    if (!consent) return reply.code(404).send(NOT_FOUND);
    return reply.code(201).send({
      consent: {
        wordingVersion: consent.wordingVersion,
        locale: consent.locale,
        givenAt: consent.givenAt.toISOString(),
      },
    });
  });
}

/**
 * preHandler for routes that create a routine for `:childId` (routines module, S-22): 403
 * `forbidden-origin` unless the Origin header is our web origin (`publicUrl`, as for the
 * child routes; a missing header is refused), 401 without a login, 404 for an unknown or
 * another parent's child, 403 `consent-required` without consent to the current wording.
 * The route handler runs only after all of these pass.
 */
export function routineConsentGuard(
  service: AuthService,
  store: ChildProfileStore,
  publicUrl: string,
): preHandlerAsyncHookHandler {
  const origin = new URL(publicUrl).origin;
  return async (request, reply) => {
    if (!fromOrigin(request, origin)) return reply.code(403).send(FORBIDDEN_ORIGIN);
    return requireLoginAndConsent(service, store, request, reply);
  };
}

/**
 * preHandler for routes that only read a routine of `:childId` (S-23): the checks of
 * `routineConsentGuard` without the Origin check, since a read changes nothing and browsers
 * send no Origin on a same-origin GET. 401 without a login, 404 for an unknown or another
 * parent's child, 403 `consent-required` without consent to the current wording.
 */
export function routineReadGuard(
  service: AuthService,
  store: ChildProfileStore,
): preHandlerAsyncHookHandler {
  return async (request, reply) => requireLoginAndConsent(service, store, request, reply);
}

/**
 * preHandler for routes on the parent's own data of `:childId` that must keep working without
 * consent to the current wording, such as listing and deleting photos (S-26, PRV-05): 401
 * without a login, 404 for an unknown or another parent's child. With `publicUrl` it first
 * answers 403 `forbidden-origin` unless the Origin header is our web origin (for changes).
 */
export function ownChildGuard(
  service: AuthService,
  store: ChildProfileStore,
  publicUrl?: string,
): preHandlerAsyncHookHandler {
  const origin = publicUrl === undefined ? undefined : new URL(publicUrl).origin;
  return async (request, reply) => {
    if (origin !== undefined && !fromOrigin(request, origin)) {
      return reply.code(403).send(FORBIDDEN_ORIGIN);
    }
    const user = await service.currentUser(request, reply);
    if (!user) return reply.code(401).send(LOGIN_REQUIRED);
    if (!(await store.get(user.id, childIdOf(request)))) return reply.code(404).send(NOT_FOUND);
    return undefined;
  };
}

async function requireLoginAndConsent(
  service: AuthService,
  store: ChildProfileStore,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const user = await service.currentUser(request, reply);
  if (!user) return reply.code(401).send(LOGIN_REQUIRED);
  try {
    await requireRoutineConsent(store, user.id, childIdOf(request));
  } catch (error) {
    if (error instanceof ChildNotFoundError) return reply.code(404).send(NOT_FOUND);
    if (error instanceof ConsentRequiredError) {
      return reply.code(403).send({ error: error.code });
    }
    throw error;
  }
  return undefined;
}

/** Without login configured every child route answers 503, like the login routes. */
export function registerChildrenUnavailable(app: FastifyInstance): void {
  const unavailable = (_request: FastifyRequest, reply: FastifyReply) =>
    reply.code(503).send({ error: 'login-unavailable' });
  app.all(CHILDREN_BASE_PATH, unavailable);
  app.all(`${CHILDREN_BASE_PATH}/*`, unavailable);
}
