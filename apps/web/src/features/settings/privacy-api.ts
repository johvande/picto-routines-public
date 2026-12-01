// Client for the privacy settings routes of the API accounts module (S-21). Answers are
// checked here, at the boundary. The provider list comes from the API (router config); the
// web app only maps provider IDs to display names through packages/i18n.
import { OPT_IN_IDS, OPT_IN_WORDING_VERSIONS, type OptInId, type OptInLocale } from '@picto/i18n';

export const PRIVACY_SETTINGS_URL = '/v1/settings/privacy';

export interface OptInState {
  granted: boolean;
  /** The parent agreed to older wording; the opt-in is off until they agree to the new text. */
  outdatedGrant: boolean;
  /** The version the API expects for a grant (the current wording). */
  wordingVersion: string;
  /** ISO time of the latest change, null when never changed. */
  changedAt: string | null;
  /** Revision of the state shown (0 when never changed); every change sends it back. */
  revision: number;
}

export interface ProviderListing {
  id: string;
  region: 'eu' | 'non-eu';
  enabled: boolean;
}

export interface PrivacySettings {
  optIns: Record<OptInId, OptInState>;
  providers: ProviderListing[];
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function parseState(raw: unknown): OptInState {
  if (
    !isObject(raw) ||
    typeof raw['granted'] !== 'boolean' ||
    typeof raw['outdatedGrant'] !== 'boolean' ||
    typeof raw['wordingVersion'] !== 'string' ||
    !(raw['changedAt'] === null || typeof raw['changedAt'] === 'string') ||
    typeof raw['revision'] !== 'number' ||
    !Number.isSafeInteger(raw['revision']) ||
    raw['revision'] < 0
  ) {
    throw new Error('privacy settings: malformed opt-in');
  }
  return {
    granted: raw['granted'],
    outdatedGrant: raw['outdatedGrant'],
    wordingVersion: raw['wordingVersion'],
    changedAt: raw['changedAt'],
    revision: raw['revision'],
  };
}

function parseProvider(raw: unknown): ProviderListing {
  if (
    !isObject(raw) ||
    typeof raw['id'] !== 'string' ||
    (raw['region'] !== 'eu' && raw['region'] !== 'non-eu') ||
    typeof raw['enabled'] !== 'boolean'
  ) {
    throw new Error('privacy settings: malformed provider');
  }
  return { id: raw['id'], region: raw['region'], enabled: raw['enabled'] };
}

function parseSettings(raw: unknown): PrivacySettings {
  if (!isObject(raw) || !isObject(raw['optIns']) || !Array.isArray(raw['providers'])) {
    throw new Error('privacy settings: malformed response');
  }
  const optIns = raw['optIns'];
  return {
    optIns: {
      'non-eu-providers': parseState(optIns['non-eu-providers']),
      'model-improvement': parseState(optIns['model-improvement']),
    } satisfies Record<(typeof OPT_IN_IDS)[number], OptInState>,
    providers: raw['providers'].map(parseProvider),
  };
}

/** Both opt-ins and the provider list, or 'login-required'. Throws on other failures. */
export async function fetchPrivacySettings(
  fetchImpl: typeof fetch = fetch,
): Promise<PrivacySettings | 'login-required'> {
  const res = await fetchImpl(PRIVACY_SETTINGS_URL, { headers: { accept: 'application/json' } });
  if (res.status === 401) return 'login-required';
  if (!res.ok) throw new Error(`privacy settings: HTTP ${res.status}`);
  return parseSettings(await res.json());
}

/** Error code of the API when the revision sent is no longer the latest (409). */
export const OPT_IN_REVISION_CONFLICT = 'opt-in-revision-conflict';

/**
 * `conflict`: the setting changed elsewhere (another tab or device) after this page loaded;
 * nothing was saved. `outdated`: the wording changed; nothing was saved.
 */
export type ChangeOptInResult =
  { optIn: OptInState } | 'conflict' | 'outdated' | 'login-required' | 'failed';

/**
 * Turns one opt-in on or off, sending the wording version this build shows, the language it
 * was shown in (optInWordingLocale in packages/i18n) and the revision of the state shown.
 */
export async function changeOptIn(
  optIn: OptInId,
  granted: boolean,
  revision: number,
  locale: OptInLocale,
  fetchImpl: typeof fetch = fetch,
): Promise<ChangeOptInResult> {
  try {
    const res = await fetchImpl(`${PRIVACY_SETTINGS_URL}/opt-ins/${optIn}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        granted,
        wordingVersion: OPT_IN_WORDING_VERSIONS[optIn],
        locale,
        revision,
      }),
    });
    if (res.status === 409) {
      const body: unknown = await res.json().catch(() => undefined);
      return isObject(body) && body['error'] === OPT_IN_REVISION_CONFLICT ? 'conflict' : 'outdated';
    }
    if (res.status === 401) return 'login-required';
    if (!res.ok) return 'failed';
    const body: unknown = await res.json();
    return { optIn: parseState(isObject(body) ? body['optIn'] : undefined) };
  } catch {
    return 'failed';
  }
}
