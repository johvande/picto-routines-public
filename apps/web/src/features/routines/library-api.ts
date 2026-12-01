// Client for a child's saved routines (S-29, DM-03): the list, duplicate, delete, version
// history, restore and named snapshots. Answers are checked here, at the boundary. The account
// and the child's ownership come from the session on the server.
import { CHILDREN_URL } from '../children/children-api';

export interface RoutineItem {
  id: string;
  /** Null when the stored routine cannot be read. */
  title: string | null;
  version: number;
  versionCount: number;
  stepCount: number | null;
  createdAt: string;
  updatedAt: string;
  /** Snapshot names of the routine's versions, oldest version first. */
  names: string[];
}

export interface VersionItem {
  version: number;
  savedAt: string;
  stepCount: number | null;
  name: string | null;
}

export interface History {
  title: string | null;
  /** Newest first. */
  versions: VersionItem[];
}

type Lookup<T> = T | 'login-required' | 'not-found' | 'failed';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isVersion = (v: unknown): v is number => isCount(v) && v >= 1;

class MalformedError extends Error {
  constructor() {
    super('library: malformed response');
  }
}

function routineItem(raw: unknown): RoutineItem {
  if (!isObject(raw)) throw new MalformedError();
  const { id, title, version, versionCount, stepCount, createdAt, updatedAt, names } = raw;
  if (
    !isString(id) ||
    (title !== null && !isString(title)) ||
    !isVersion(version) ||
    !isVersion(versionCount) ||
    (stepCount !== null && !isCount(stepCount)) ||
    !isString(createdAt) ||
    !isString(updatedAt) ||
    !Array.isArray(names) ||
    !(names as unknown[]).every(isString)
  ) {
    throw new MalformedError();
  }
  return { id, title, version, versionCount, stepCount, createdAt, updatedAt, names };
}

function versionItem(raw: unknown): VersionItem {
  if (!isObject(raw)) throw new MalformedError();
  const { version, savedAt, stepCount, name } = raw;
  if (
    !isVersion(version) ||
    !isString(savedAt) ||
    (stepCount !== null && !isCount(stepCount)) ||
    (name !== null && !isString(name))
  ) {
    throw new MalformedError();
  }
  return { version, savedAt, stepCount, name };
}

const routinesUrl = (childId: string) => `${CHILDREN_URL}/${encodeURIComponent(childId)}/routines`;
const routineUrl = (childId: string, routineId: string) =>
  `${routinesUrl(childId)}/${encodeURIComponent(routineId)}`;
const versionUrl = (childId: string, routineId: string, version: number) =>
  `${routineUrl(childId, routineId)}/versions/${version}`;

const jsonHeaders = { 'content-type': 'application/json', accept: 'application/json' };

/**
 * The parent has not consented to the current wording: duplicate, restore and naming change
 * data and need it (listing, history and deletes do not, PRV-05).
 */
const consentRequired = (res: Response, body: unknown) =>
  res.status === 403 && isObject(body) && body['error'] === 'consent-required';

async function lookup<T>(
  url: string,
  parse: (body: unknown) => T,
  fetchImpl: typeof fetch,
): Promise<Lookup<T>> {
  try {
    const res = await fetchImpl(url, { headers: { accept: 'application/json' } });
    if (res.status === 401) return 'login-required';
    if (res.status === 404) return 'not-found';
    if (!res.ok) return 'failed';
    return parse(await res.json());
  } catch {
    return 'failed';
  }
}

/** The child's routines, last changed first. */
export function fetchRoutineList(
  childId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Lookup<{ routines: RoutineItem[] }>> {
  return lookup(
    routinesUrl(childId),
    (body) => {
      if (!isObject(body) || !Array.isArray(body['routines'])) throw new MalformedError();
      return { routines: (body['routines'] as unknown[]).map(routineItem) };
    },
    fetchImpl,
  );
}

/** Every version of one routine, newest first. */
export function fetchHistory(
  childId: string,
  routineId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Lookup<History>> {
  return lookup(
    `${routineUrl(childId, routineId)}/versions`,
    (body) => {
      if (!isObject(body) || !Array.isArray(body['versions'])) throw new MalformedError();
      const title = body['title'];
      if (title !== null && !isString(title)) throw new MalformedError();
      return { title, versions: (body['versions'] as unknown[]).map(versionItem) };
    },
    fetchImpl,
  );
}

/** A copy of the latest version as a new routine for the same child. */
export async function duplicateRoutine(
  childId: string,
  routineId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string } | 'login-required' | 'consent-required' | 'failed'> {
  try {
    // No body, so no JSON content type: Fastify answers 400 to an empty JSON body.
    const res = await fetchImpl(`${routineUrl(childId, routineId)}/duplicates`, {
      method: 'POST',
      headers: { accept: 'application/json' },
    });
    if (res.status === 401) return 'login-required';
    const body: unknown = await res.json().catch(() => undefined);
    if (consentRequired(res, body)) return 'consent-required';
    if (res.status !== 201 || !isObject(body) || !isString(body['id'])) return 'failed';
    return { id: body['id'] };
  } catch {
    return 'failed';
  }
}

/** Deletes the routine with every version, name and stored PDF. */
export async function deleteRoutine(
  childId: string,
  routineId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<'deleted' | 'login-required' | 'failed'> {
  try {
    const res = await fetchImpl(routineUrl(childId, routineId), {
      method: 'DELETE',
      headers: { accept: 'application/json' },
    });
    if (res.status === 401) return 'login-required';
    // Already gone counts as deleted.
    return res.status === 204 || res.status === 404 ? 'deleted' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Stores `version` again as the next version, on `baseVersion` (the latest on screen). */
export async function restoreVersion(
  childId: string,
  routineId: string,
  version: number,
  baseVersion: number,
  fetchImpl: typeof fetch = fetch,
): Promise<{ version: number } | 'conflict' | 'login-required' | 'consent-required' | 'failed'> {
  try {
    const res = await fetchImpl(`${versionUrl(childId, routineId, version)}/restore`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ baseVersion }),
    });
    if (res.status === 401) return 'login-required';
    if (res.status === 409) return 'conflict';
    const body: unknown = await res.json().catch(() => undefined);
    if (consentRequired(res, body)) return 'consent-required';
    if (res.status !== 201 || !isObject(body) || !isVersion(body['version'])) return 'failed';
    return { version: body['version'] };
  } catch {
    return 'failed';
  }
}

export type NameResult =
  'saved' | 'name-taken' | 'invalid' | 'login-required' | 'consent-required' | 'failed';

/** Names one version (a snapshot such as "schooldagen"). */
export async function setSnapshotName(
  childId: string,
  routineId: string,
  version: number,
  name: string,
  fetchImpl: typeof fetch = fetch,
): Promise<NameResult> {
  try {
    const res = await fetchImpl(`${versionUrl(childId, routineId, version)}/name`, {
      method: 'PUT',
      headers: jsonHeaders,
      body: JSON.stringify({ name }),
    });
    if (res.ok) return 'saved';
    if (res.status === 401) return 'login-required';
    if (res.status === 409) return 'name-taken';
    if (res.status === 400) return 'invalid';
    const body: unknown = await res.json().catch(() => undefined);
    return consentRequired(res, body) ? 'consent-required' : 'failed';
  } catch {
    return 'failed';
  }
}

/** Removes the name of one version. */
export async function clearSnapshotName(
  childId: string,
  routineId: string,
  version: number,
  fetchImpl: typeof fetch = fetch,
): Promise<NameResult> {
  try {
    const res = await fetchImpl(`${versionUrl(childId, routineId, version)}/name`, {
      method: 'DELETE',
      headers: { accept: 'application/json' },
    });
    if (res.status === 401) return 'login-required';
    return res.status === 204 || res.status === 404 ? 'saved' : 'failed';
  } catch {
    return 'failed';
  }
}
