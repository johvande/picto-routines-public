// Client for the AI settings routes of the API accounts module (ADR-0089): a parent's own
// key for Claude, Grok or Gemini. The key goes to the API once, on save, and never comes
// back: answers carry the provider, model and the key's last four characters only. Answers
// are checked here, at the boundary.

export const AI_SETTINGS_URL = '/v1/settings/ai';

export const OWN_AI_PROVIDERS = ['anthropic', 'xai', 'gemini'] as const;
export type OwnAiProvider = (typeof OWN_AI_PROVIDERS)[number];

export interface OwnAiKey {
  provider: OwnAiProvider;
  model: string;
  keyHint: string;
  updatedAt: string;
}

export interface OwnAiSettings {
  key: OwnAiKey | null;
  nonEuAllowed: boolean;
  /** A key is stored and the non-EU opt-in is on: routines use it. */
  active: boolean;
  providers: { id: OwnAiProvider; models: string[] }[];
}

export type OwnAiError =
  | 'invalid-key'
  | 'rate-limited'
  | 'unavailable'
  | 'bad-response'
  | 'key-format'
  | 'key-required'
  | 'opt-in'
  | 'failed';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isProvider = (v: unknown): v is OwnAiProvider =>
  typeof v === 'string' && (OWN_AI_PROVIDERS as readonly string[]).includes(v);

function parseKey(raw: unknown): OwnAiKey | null {
  if (raw === null) return null;
  if (
    !isObject(raw) ||
    !isProvider(raw['provider']) ||
    typeof raw['model'] !== 'string' ||
    typeof raw['keyHint'] !== 'string' ||
    typeof raw['updatedAt'] !== 'string'
  ) {
    throw new Error('ai settings: malformed key');
  }
  return {
    provider: raw['provider'],
    model: raw['model'],
    keyHint: raw['keyHint'],
    updatedAt: raw['updatedAt'],
  };
}

export function parseOwnAiSettings(raw: unknown): OwnAiSettings {
  if (
    !isObject(raw) ||
    typeof raw['nonEuAllowed'] !== 'boolean' ||
    typeof raw['active'] !== 'boolean' ||
    !Array.isArray(raw['providers'])
  ) {
    throw new Error('ai settings: malformed response');
  }
  const providers = raw['providers'].map((p: unknown) => {
    if (
      !isObject(p) ||
      !isProvider(p['id']) ||
      !Array.isArray(p['models']) ||
      !p['models'].every((m) => typeof m === 'string')
    ) {
      throw new Error('ai settings: malformed provider');
    }
    return { id: p['id'], models: p['models'] as string[] };
  });
  return {
    key: parseKey(raw['key']),
    nonEuAllowed: raw['nonEuAllowed'],
    active: raw['active'],
    providers,
  };
}

const JSON_HEADERS = { 'content-type': 'application/json', accept: 'application/json' };

export async function fetchOwnAiSettings(
  fetchImpl: typeof fetch = fetch,
): Promise<OwnAiSettings | 'login-required'> {
  const res = await fetchImpl(AI_SETTINGS_URL, { headers: { accept: 'application/json' } });
  if (res.status === 401) return 'login-required';
  if (!res.ok) throw new Error(`ai settings: HTTP ${res.status}`);
  return parseOwnAiSettings(await res.json());
}

const ERROR_CODES: Record<string, OwnAiError> = {
  'key-format': 'key-format',
  'key-required': 'key-required',
  'non-eu-opt-in-required': 'opt-in',
};

async function settingsOrError(res: Response): Promise<OwnAiSettings | { error: OwnAiError }> {
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => undefined);
    const code = isObject(body) && typeof body['error'] === 'string' ? body['error'] : '';
    return { error: ERROR_CODES[code] ?? 'failed' };
  }
  return parseOwnAiSettings(await res.json());
}

/** Saves provider and model, with a key when one was pasted (else the model only). */
export async function saveOwnAiKey(
  change: { provider: OwnAiProvider; model: string; key?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<OwnAiSettings | { error: OwnAiError }> {
  try {
    const res = await fetchImpl(AI_SETTINGS_URL, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify(change),
    });
    return await settingsOrError(res);
  } catch {
    return { error: 'failed' };
  }
}

export async function removeOwnAiKey(
  fetchImpl: typeof fetch = fetch,
): Promise<OwnAiSettings | { error: OwnAiError }> {
  try {
    return await settingsOrError(
      await fetchImpl(AI_SETTINGS_URL, {
        method: 'DELETE',
        headers: { accept: 'application/json' },
      }),
    );
  } catch {
    return { error: 'failed' };
  }
}

const TEST_REASONS = ['invalid-key', 'rate-limited', 'unavailable', 'bad-response'] as const;

/** Runs the connection test with the stored key. */
export async function testOwnAiKey(
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true } | { error: OwnAiError }> {
  try {
    const res = await fetchImpl(`${AI_SETTINGS_URL}/test`, {
      method: 'POST',
      headers: { accept: 'application/json' },
    });
    const body: unknown = await res.json().catch(() => undefined);
    if (res.status === 409) return { error: 'opt-in' };
    if (!res.ok || !isObject(body)) return { error: 'failed' };
    if (body['ok'] === true) return { ok: true };
    const reason = body['reason'];
    return {
      error: (TEST_REASONS as readonly unknown[]).includes(reason)
        ? (reason as OwnAiError)
        : 'failed',
    };
  } catch {
    return { error: 'failed' };
  }
}
