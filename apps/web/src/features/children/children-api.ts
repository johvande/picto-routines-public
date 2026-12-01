// Client for the child profile routes of the API accounts module (S-20). Answers are checked
// here, at the boundary. A child profile holds a nickname and an optional age band only
// (DM-04); nothing else is ever sent.
import { CHILD_CONSENT_WORDING_VERSION, type ChildConsentLocale } from '@picto/i18n';

/** Same limit as the API (NICKNAME_MAX_LENGTH), in code points. */
export const NICKNAME_MAX_LENGTH = 40;

/**
 * Length of a nickname as the API counts it: code points of the NFC, trimmed text. A native
 * `maxLength` counts UTF-16 code units instead, so the form checks with this.
 */
export const nicknameLength = (nickname: string): number =>
  [...nickname.normalize('NFC').trim()].length;

/** Same list as the API (apps/api accounts module, AGE_BANDS). */
export const AGE_BANDS = ['0-2', '3-5', '6-8', '9-11', '12-14', '15-17', '18-plus'] as const;
export type AgeBand = (typeof AGE_BANDS)[number];

export const AGE_BAND_MESSAGES = {
  '0-2': 'children.ageBand.band0to2',
  '3-5': 'children.ageBand.band3to5',
  '6-8': 'children.ageBand.band6to8',
  '9-11': 'children.ageBand.band9to11',
  '12-14': 'children.ageBand.band12to14',
  '15-17': 'children.ageBand.band15to17',
  '18-plus': 'children.ageBand.band18plus',
} as const satisfies Record<AgeBand, string>;

export interface Child {
  id: string;
  nickname: string;
  ageBand: AgeBand | null;
  consent: { given: boolean; wordingVersion: string };
}

export interface NewChild {
  nickname: string;
  ageBand: AgeBand | null;
}

export const CHILDREN_URL = '/v1/children';

const childUrl = (id: string) => `${CHILDREN_URL}/${encodeURIComponent(id)}`;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const isAgeBand = (v: unknown): v is AgeBand =>
  typeof v === 'string' && (AGE_BANDS as readonly string[]).includes(v);

function parseChild(raw: unknown): Child {
  const consent = isObject(raw) ? raw['consent'] : undefined;
  if (
    !isObject(raw) ||
    typeof raw['id'] !== 'string' ||
    typeof raw['nickname'] !== 'string' ||
    !(raw['ageBand'] === null || isAgeBand(raw['ageBand'])) ||
    !isObject(consent) ||
    typeof consent['given'] !== 'boolean' ||
    typeof consent['wordingVersion'] !== 'string'
  ) {
    throw new Error('children: malformed response');
  }
  return {
    id: raw['id'],
    nickname: raw['nickname'],
    ageBand: raw['ageBand'],
    consent: { given: consent['given'], wordingVersion: consent['wordingVersion'] },
  };
}

const jsonHeaders = { 'content-type': 'application/json', accept: 'application/json' };

async function childFrom(res: Response): Promise<Child> {
  const body: unknown = await res.json();
  return parseChild(isObject(body) ? body['child'] : undefined);
}

/** The logged-in parent's children, or 'login-required'. Throws on other failures. */
export async function fetchChildren(
  fetchImpl: typeof fetch = fetch,
): Promise<Child[] | 'login-required'> {
  const res = await fetchImpl(CHILDREN_URL, { headers: { accept: 'application/json' } });
  if (res.status === 401) return 'login-required';
  if (!res.ok) throw new Error(`children: HTTP ${res.status}`);
  const body: unknown = await res.json();
  if (!isObject(body) || !Array.isArray(body['children'])) {
    throw new Error('children: malformed response');
  }
  return body['children'].map(parseChild);
}

export type CreateChildResult = { child: Child } | 'invalid' | 'login-required' | 'failed';

export async function createChild(
  input: NewChild,
  fetchImpl: typeof fetch = fetch,
): Promise<CreateChildResult> {
  if (nicknameLength(input.nickname) > NICKNAME_MAX_LENGTH) return 'invalid';
  try {
    const res = await fetchImpl(CHILDREN_URL, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify(
        input.ageBand === null
          ? { nickname: input.nickname }
          : { nickname: input.nickname, ageBand: input.ageBand },
      ),
    });
    if (res.status === 400) return 'invalid';
    if (res.status === 401) return 'login-required';
    if (!res.ok) return 'failed';
    return { child: await childFrom(res) };
  } catch {
    return 'failed';
  }
}

/** One child of the logged-in parent. Throws on failures other than 401 and 404. */
export async function fetchChild(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Child | 'not-found' | 'login-required'> {
  const res = await fetchImpl(childUrl(id), { headers: { accept: 'application/json' } });
  if (res.status === 401) return 'login-required';
  if (res.status === 404) return 'not-found';
  if (!res.ok) throw new Error(`children: HTTP ${res.status}`);
  return childFrom(res);
}

export async function deleteChild(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<'deleted' | 'not-found' | 'failed'> {
  try {
    const res = await fetchImpl(childUrl(id), { method: 'DELETE' });
    if (res.status === 404) return 'not-found';
    return res.ok ? 'deleted' : 'failed';
  } catch {
    return 'failed';
  }
}

export type ConsentResult = 'given' | 'outdated' | 'not-found' | 'login-required' | 'failed';

/**
 * Stores the parent's consent to the wording this build shows (PRV-02), with the language
 * that wording was shown in (consentWordingLocale in packages/i18n).
 */
export async function giveConsent(
  id: string,
  locale: ChildConsentLocale,
  fetchImpl: typeof fetch = fetch,
): Promise<ConsentResult> {
  try {
    const res = await fetchImpl(`${childUrl(id)}/consent`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ wordingVersion: CHILD_CONSENT_WORDING_VERSION, locale }),
    });
    if (res.ok) return 'given';
    if (res.status === 409) return 'outdated';
    if (res.status === 404) return 'not-found';
    if (res.status === 401) return 'login-required';
    return 'failed';
  } catch {
    return 'failed';
  }
}
