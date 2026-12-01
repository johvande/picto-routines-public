// HTTP routes for a parent's own AI key (bring your own key, ADR-0089). GET shows the stored
// provider, model and the key's last four characters, never the key. PUT stores a key (or
// changes only the model), DELETE removes it, POST /test runs the connection test with the
// stored key. Changes need our own web origin in the Origin header, like the opt-in routes.
// A key is stored only while the parent's opt-in to providers outside the EU is on (PRV-04):
// Claude, Grok and Gemini all process outside the EU. Nothing here logs; errors are fixed
// codes, never the key or the provider's error text.
import {
  PERSONAL_MODELS,
  checkPersonalProvider,
  createPersonalProvider,
  isPersonalModel,
  looksLikeProviderKey,
  type ConnectionCheck,
} from '@picto/llm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  AI_KEY_PROVIDERS,
  isAiKeyProvider,
  type AiKeyStore,
  type AiKeySummary,
  type RevealedAiKey,
} from './ai-keys.js';
import type { AuthService, AuthUser } from './auth-service.js';
import { fromOrigin } from './children-routes.js';
import type { OptInStore } from './opt-ins.js';

export const AI_SETTINGS_PATH = '/v1/settings/ai';

/** Keys are short; anything longer is not a key. */
const MAX_KEY_LENGTH = 400;

export interface AiKeyRoutesOptions {
  service: AuthService;
  store: AiKeyStore;
  optIns: OptInStore;
  /** Public origin of the web app (PICTO_PUBLIC_URL). */
  publicUrl: string;
  /** The connection test; tests inject a fake. Defaults to a real call to the provider. */
  check?: (key: RevealedAiKey) => Promise<ConnectionCheck>;
}

const LOGIN_REQUIRED = { error: 'login-required' } as const;
const FORBIDDEN_ORIGIN = { error: 'forbidden-origin' } as const;

const defaultCheck = (stored: RevealedAiKey) =>
  checkPersonalProvider(createPersonalProvider(stored.provider, stored.key, stored.model));

const summaryJson = (summary: AiKeySummary | null) =>
  summary && {
    provider: summary.provider,
    model: summary.model,
    keyHint: summary.keyHint,
    updatedAt: summary.updatedAt.toISOString(),
  };

/** Providers and their models, so the web app shows only what the server accepts. */
const PROVIDERS = AI_KEY_PROVIDERS.map((id) => ({ id, models: [...PERSONAL_MODELS[id]] }));

type Change = { provider: (typeof AI_KEY_PROVIDERS)[number]; model: string; key?: string };

/** `{ provider, model, key? }`, nothing else. Undefined when anything is off. */
function parseChange(body: unknown): Change | undefined {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return undefined;
  const fields = Object.keys(body);
  if (fields.some((f) => f !== 'provider' && f !== 'model' && f !== 'key')) return undefined;
  const { provider, model, key } = body as Record<string, unknown>;
  if (!isAiKeyProvider(provider) || !isPersonalModel(provider, model)) return undefined;
  if (key === undefined) return { provider, model };
  if (typeof key !== 'string' || key.length > MAX_KEY_LENGTH) return undefined;
  return { provider, model, key };
}

export function registerAiKeyRoutes(app: FastifyInstance, options: AiKeyRoutesOptions): void {
  const { service, store, optIns } = options;
  const check = options.check ?? defaultCheck;
  const origin = new URL(options.publicUrl).origin;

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

  const nonEuAllowed = async (accountId: string) =>
    (await optIns.current(accountId))['non-eu-providers'].granted;

  const state = async (accountId: string) => {
    const [summary, allowed] = await Promise.all([
      store.summary(accountId),
      nonEuAllowed(accountId),
    ]);
    return {
      key: summaryJson(summary),
      nonEuAllowed: allowed,
      // In use for routines: a key is stored and the opt-in is on.
      active: summary !== null && allowed,
      providers: PROVIDERS,
    };
  };

  app.get(AI_SETTINGS_PATH, async (request, reply) => {
    const user = await parent(request, reply);
    if (!user) return reply;
    return reply.header('cache-control', 'no-store').send(await state(user.id));
  });

  app.put(AI_SETTINGS_PATH, async (request, reply) => {
    const user = await parent(request, reply, { changes: true });
    if (!user) return reply;
    const change = parseChange(request.body);
    if (!change) return reply.code(400).send({ error: 'invalid-ai-key' });
    if (!(await nonEuAllowed(user.id))) {
      return reply.code(409).send({ error: 'non-eu-opt-in-required' });
    }
    if (change.key === undefined) {
      // Model only: allowed for the provider of the stored key.
      const current = await store.summary(user.id);
      if (!current || current.provider !== change.provider) {
        return reply.code(400).send({ error: 'key-required' });
      }
      await store.setModel(user.id, change.model);
    } else {
      const key = change.key.trim();
      if (!looksLikeProviderKey(change.provider, key)) {
        return reply.code(400).send({ error: 'key-format' });
      }
      await store.save(user.id, { provider: change.provider, model: change.model, key });
    }
    return reply.header('cache-control', 'no-store').send(await state(user.id));
  });

  app.delete(AI_SETTINGS_PATH, async (request, reply) => {
    const user = await parent(request, reply, { changes: true });
    if (!user) return reply;
    await store.remove(user.id);
    return reply.header('cache-control', 'no-store').send(await state(user.id));
  });

  app.post(`${AI_SETTINGS_PATH}/test`, async (request, reply) => {
    const user = await parent(request, reply, { changes: true });
    if (!user) return reply;
    if (!(await nonEuAllowed(user.id))) {
      return reply.code(409).send({ error: 'non-eu-opt-in-required' });
    }
    const stored = await store.reveal(user.id);
    if (!stored) return reply.code(404).send({ error: 'no-ai-key' });
    const result = await check(stored);
    return reply.header('cache-control', 'no-store').send(result);
  });
}

/** Without login configured the AI settings routes answer 503, like the other settings. */
export function registerAiSettingsUnavailable(app: FastifyInstance): void {
  const unavailable = (_request: FastifyRequest, reply: FastifyReply) =>
    reply.code(503).send({ error: 'login-unavailable' });
  app.all(AI_SETTINGS_PATH, unavailable);
  app.all(`${AI_SETTINGS_PATH}/*`, unavailable);
}
