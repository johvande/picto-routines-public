import type { HostResolver } from './adapters/address.js';
import { HOSTED_ADAPTERS } from './adapters/from-config.js';
import { LlmProviderError } from './errors.js';
import type { PersonalProvider } from './router.js';

// Bring your own key (ADR-0089): a parent pastes their own API key for Claude (Anthropic),
// Grok (xAI) or Gemini (Google) in the settings and picks a model. The accounts module
// stores the key encrypted and hands it to an adapter for one call at a time; this file
// never stores, logs or returns a key.

/** Providers a parent can bring their own key for, in the order the settings list them. */
export const PERSONAL_PROVIDER_IDS = ['anthropic', 'xai', 'gemini'] as const;
export type PersonalProviderId = (typeof PERSONAL_PROVIDER_IDS)[number];

export const isPersonalProviderId = (value: unknown): value is PersonalProviderId =>
  typeof value === 'string' && (PERSONAL_PROVIDER_IDS as readonly string[]).includes(value);

/**
 * Models a parent can pick per provider; the first one is the default. Checked against each
 * provider's model page on 30 Nov 2026 (ADR-0089): Anthropic models overview, xAI pricing
 * page ("grok-4.7" latest), Gemini models page (stable models).
 */
export const PERSONAL_MODELS = {
  anthropic: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  xai: ['grok-4.7', 'grok-4.3'],
  gemini: ['gemini-3.8-flash', 'gemini-4-argon', 'gemini-3.5-flash-lite'],
} as const satisfies Record<PersonalProviderId, readonly string[]>;

export const defaultPersonalModel = (provider: PersonalProviderId): string =>
  PERSONAL_MODELS[provider][0];

export const isPersonalModel = (provider: PersonalProviderId, model: unknown): model is string =>
  typeof model === 'string' && (PERSONAL_MODELS[provider] as readonly string[]).includes(model);

/**
 * A rough shape check per provider before a key is stored, so a paste with spaces, quotes or
 * a key of another provider is refused early. The connection test is the real check.
 */
const KEY_SHAPES: Record<PersonalProviderId, RegExp> = {
  anthropic: /^sk-ant-[A-Za-z0-9_-]{20,300}$/,
  xai: /^xai-[A-Za-z0-9_-]{20,300}$/,
  gemini: /^[A-Za-z0-9_-]{30,100}$/,
};
export const looksLikeProviderKey = (provider: PersonalProviderId, key: string): boolean =>
  KEY_SHAPES[provider].test(key);

/** The last four characters, for "key ending in ...abcd" in the settings. */
export const keyHint = (key: string): string => key.slice(-4);

/** Variable name the adapter would read without an own key; never set anywhere. */
const UNUSED_AUTH_ENV = 'PICTO_PERSONAL_KEY_UNUSED';

export interface PersonalProviderOptions {
  /** Test seams, as on the hosted adapters. */
  fetch?: typeof fetch;
  resolve?: HostResolver;
  timeoutMs?: number;
}

/** An adapter for one parent's own key. Create it per call; do not keep it. */
export function createPersonalProvider(
  provider: PersonalProviderId,
  apiKey: string,
  model: string,
  options: PersonalProviderOptions = {},
): PersonalProvider {
  return {
    model,
    provider: HOSTED_ADAPTERS[provider]({
      authEnv: UNUSED_AUTH_ENV,
      apiKey,
      env: {},
      // Current models think before they answer; give them more time than the fallbacks.
      timeoutMs: options.timeoutMs ?? 60_000,
      ...(options.fetch && { fetch: options.fetch }),
      ...(options.resolve && { resolve: options.resolve }),
    }),
  };
}

export type ConnectionCheck =
  | { ok: true }
  | { ok: false; reason: 'invalid-key' | 'rate-limited' | 'unavailable' | 'bad-response' };

/** The fixed request of the connection test: no routine, no child data, nothing personal. */
const CHECK_SCHEMA = {
  name: 'connection_check',
  schema: {
    type: 'object',
    properties: { ok: { type: 'boolean' } },
    required: ['ok'],
  },
};

/**
 * "Test connection": one small structured call with fixed, content-free text through the
 * same adapter and request shape the routines use, so a pass means routines can work too.
 * Answers a reason code only; never the key or the provider's error text.
 */
export async function checkPersonalProvider(own: PersonalProvider): Promise<ConnectionCheck> {
  try {
    const response = await own.provider.complete({
      model: own.model,
      messages: [
        { role: 'system', content: 'This is a connection test.' },
        { role: 'user', content: 'Call the tool with ok set to true.' },
      ],
      responseSchema: CHECK_SCHEMA,
      temperature: 0,
      maxTokens: 1024,
    });
    const answer = JSON.parse(response.content) as unknown;
    return typeof answer === 'object' && answer !== null && 'ok' in answer && answer.ok === true
      ? { ok: true }
      : { ok: false, reason: 'bad-response' };
  } catch (error) {
    if (!(error instanceof LlmProviderError)) return { ok: false, reason: 'unavailable' };
    const { code, status } = error;
    // Gemini answers a wrong key with 400 API_KEY_INVALID; the others with 401 or 403.
    if (code === 'refused' || status === 401 || status === 403) {
      return { ok: false, reason: 'invalid-key' };
    }
    if (status === 400 && own.provider.id === 'gemini') return { ok: false, reason: 'invalid-key' };
    if (status === 429) return { ok: false, reason: 'rate-limited' };
    if (code === 'bad-response') return { ok: false, reason: 'bad-response' };
    return { ok: false, reason: 'unavailable' };
  }
}
