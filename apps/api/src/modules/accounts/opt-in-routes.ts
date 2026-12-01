// HTTP routes for the privacy opt-ins of the logged-in parent (S-21, PRV-04, PRV-06).
// GET shows both opt-ins and the LLM providers from the router config (name and region come
// from the server, never from the web app). PUT changes one opt-in; like the child routes it
// needs our own web origin in the Origin header (a missing header is refused).
// A grant must name the current wording version; a revoke is never refused for an older one,
// since withdrawing must stay as easy as agreeing (it is stored under the current version).
// Every change sends the revision it was based on; a stale one answers 409
// `opt-in-revision-conflict` with the current state and writes nothing, so a tab showing an
// old state cannot overwrite a newer choice (a withdrawal above all). Nothing here logs.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService, AuthUser } from './auth-service.js';
import { fromOrigin } from './children-routes.js';
import {
  OPT_INS,
  OPT_IN_WORDING_VERSIONS,
  isOptIn,
  parseOptInChange,
  type OptIn,
  type OptInState,
  type OptInStore,
} from './opt-ins.js';

export const PRIVACY_SETTINGS_PATH = '/v1/settings/privacy';

/** One LLM provider entry of the router config, as the settings screen lists it. */
export interface ProviderListing {
  id: string;
  region: 'eu' | 'non-eu';
  enabled: boolean;
}

export interface OptInRoutesOptions {
  service: AuthService;
  store: OptInStore;
  /** Public origin of the web app (PICTO_PUBLIC_URL). */
  publicUrl: string;
  /** From the router config, in routing order. */
  providers: readonly ProviderListing[];
}

const LOGIN_REQUIRED = { error: 'login-required' } as const;
const FORBIDDEN_ORIGIN = { error: 'forbidden-origin' } as const;

/** The opt-in as the web app sees it: the version it must show is the current one. */
const stateJson = (optIn: OptIn, state: OptInState) => ({
  granted: state.granted,
  outdatedGrant: state.outdatedGrant,
  wordingVersion: OPT_IN_WORDING_VERSIONS[optIn],
  changedAt: state.changedAt?.toISOString() ?? null,
  revision: state.revision,
});

/** Stable error code of a change based on a revision that is no longer the latest. */
export const OPT_IN_REVISION_CONFLICT = 'opt-in-revision-conflict';

const optInOf = (request: FastifyRequest): string => {
  const params = request.params as Record<string, unknown> | undefined;
  const id = params?.['optIn'];
  return typeof id === 'string' ? id : '';
};

export function registerOptInRoutes(app: FastifyInstance, options: OptInRoutesOptions): void {
  const { service, store } = options;
  const origin = new URL(options.publicUrl).origin;
  const providers = options.providers.map((p) => ({
    id: p.id,
    region: p.region,
    enabled: p.enabled,
  }));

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

  app.get(PRIVACY_SETTINGS_PATH, async (request, reply) => {
    const user = await parent(request, reply);
    if (!user) return reply;
    const states = await store.current(user.id);
    return reply.send({
      optIns: Object.fromEntries(OPT_INS.map((o) => [o, stateJson(o, states[o])])),
      providers,
    });
  });

  app.put(`${PRIVACY_SETTINGS_PATH}/opt-ins/:optIn`, async (request, reply) => {
    const user = await parent(request, reply, { changes: true });
    if (!user) return reply;
    const optIn = optInOf(request);
    if (!isOptIn(optIn)) return reply.code(404).send({ error: 'opt-in-not-found' });
    const change = parseOptInChange(optIn, request.body);
    if (!change) return reply.code(400).send({ error: 'invalid-opt-in' });
    const current = OPT_IN_WORDING_VERSIONS[optIn];
    if (change.granted && change.wordingVersion !== current) {
      return reply.code(409).send({ error: 'opt-in-wording-outdated', wordingVersion: current });
    }
    const { status, states } = await store.record(user.id, change);
    if (status === 'conflict') {
      return reply
        .code(409)
        .send({ error: OPT_IN_REVISION_CONFLICT, optIn: stateJson(optIn, states[optIn]) });
    }
    return reply.send({ optIn: stateJson(optIn, states[optIn]) });
  });
}

/** Without login configured the privacy settings routes answer 503, like the login routes. */
export function registerPrivacySettingsUnavailable(app: FastifyInstance): void {
  const unavailable = (_request: FastifyRequest, reply: FastifyReply) =>
    reply.code(503).send({ error: 'login-unavailable' });
  app.all(PRIVACY_SETTINGS_PATH, unavailable);
  app.all(`${PRIVACY_SETTINGS_PATH}/*`, unavailable);
}
