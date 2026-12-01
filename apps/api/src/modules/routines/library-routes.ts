// Saved routines of a child (S-29, DM-03): the list, duplicate, delete, version history,
// restore and named snapshots ("schooldagen", "vakantie"). History is append-only: a restore
// stores the old version as the next one. A name labels one version; it is parent text like a
// label, so it is never logged and errors carry fixed codes only (ANL-01). Deleting a routine
// deletes its stored PDFs first (bucket object then record, like child deletion, PRV-05), then
// every version; the names go with the versions. Child memory is per concept, not per
// routine, so it stays (ADR-0084). Duplicate, restore and naming create or change data, so
// they run the routine consent guard with the Origin check. Listing, history and deleting (a
// routine or a name) are the parent's own data and keep working without consent to the
// current wording, like photos and stored PDFs (ownChildGuard, PRV-05); deletes keep the
// Origin check.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { RoutineUnreadableError, ownChildGuard, routineConsentGuard } from '../accounts/index.js';
import type { StoredRoutine } from './edits.js';
import type { RoutineRoutesOptions } from './routes.js';

export const ROUTINES_PATH = '/v1/children/:childId/routines';
const ROUTINE = `${ROUTINES_PATH}/:routineId`;
export const ROUTINE_DUPLICATES_PATH = `${ROUTINE}/duplicates`;
export const ROUTINE_RESTORE_PATH = `${ROUTINE}/versions/:version/restore`;
export const SNAPSHOT_NAME_PATH = `${ROUTINE}/versions/:version/name`;

/** routine_snapshots.name: 1 to 80 code points, like a label. */
export const SNAPSHOT_NAME_MAX_LENGTH = 80;

const NO_STORE = 'private, no-store';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Title and step count of a stored document, or null for a document without them. */
function summaryOf(doc: unknown): { title: string | null; stepCount: number | null } {
  if (!isObject(doc) || typeof doc['title'] !== 'string' || !Array.isArray(doc['steps'])) {
    return { title: null, stepCount: null };
  }
  return { title: doc['title'], stepCount: doc['steps'].length };
}

/** A version number in the path: one positive integer, or undefined. */
function pathVersion(raw: string | undefined): number | undefined {
  return raw !== undefined && /^[1-9][0-9]{0,8}$/.test(raw) ? Number(raw) : undefined;
}

/** `{ baseVersion }` and nothing else, or undefined. */
function restoreInput(body: unknown): number | undefined {
  if (!isObject(body) || Object.keys(body).some((k) => k !== 'baseVersion')) return undefined;
  const { baseVersion } = body;
  return typeof baseVersion === 'number' && Number.isInteger(baseVersion) && baseVersion >= 1
    ? baseVersion
    : undefined;
}

/**
 * `{ name }` and nothing else: NFC, trimmed, 1 to 80 code points, no control characters.
 * Undefined otherwise.
 */
export function snapshotName(body: unknown): string | undefined {
  if (!isObject(body) || Object.keys(body).some((k) => k !== 'name')) return undefined;
  if (typeof body['name'] !== 'string') return undefined;
  const name = body['name'].normalize('NFC').trim();
  const length = [...name].length;
  if (length === 0 || length > SNAPSHOT_NAME_MAX_LENGTH || /\p{Cc}/u.test(name)) return undefined;
  return name;
}

/** A stored document the duplicate and restore can copy: an object naming its routine. */
const isCopyable = (doc: unknown): doc is StoredRoutine =>
  isObject(doc) &&
  typeof doc['id'] === 'string' &&
  typeof doc['childId'] === 'string' &&
  Array.isArray(doc['steps']);

const paramsOf = (request: FastifyRequest) => request.params as Record<string, string>;

export function registerRoutineLibraryRoutes(
  app: FastifyInstance,
  options: RoutineRoutesOptions,
): void {
  const guard = routineConsentGuard(options.service, options.children, options.publicUrl);
  const readGuard = ownChildGuard(options.service, options.children);
  const deleteGuard = ownChildGuard(options.service, options.children, options.publicUrl);
  const { versions } = options;

  const sessionUser = async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await options.service.currentUser(request, reply);
    if (!user) await reply.code(401).send({ error: 'login-required' });
    return user ?? undefined;
  };

  /** The routine key of the request for the session parent, or undefined (answered). */
  const routineKey = async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await sessionUser(request, reply);
    if (!user) return undefined;
    const { childId = '', routineId = '' } = paramsOf(request);
    return { accountId: user.id, childId, routineId };
  };

  app.get(ROUTINES_PATH, { preHandler: readGuard }, async (request, reply) => {
    const user = await sessionUser(request, reply);
    if (!user) return reply;
    const childId = paramsOf(request)['childId'] ?? '';
    try {
      const list = await versions.list({ accountId: user.id, childId });
      return reply.header('cache-control', NO_STORE).send({
        routines: list.map((r) => ({
          id: r.routineId,
          ...summaryOf(r.document),
          version: r.version,
          versionCount: r.versionCount,
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
          names: r.names,
        })),
      });
    } catch {
      return reply.code(500).send({ error: 'list-failed' });
    }
  });

  // A new routine for the same child from the latest version. Photo steps keep their photo
  // (it is this child's); stored PDFs and names stay with the original.
  app.post(ROUTINE_DUPLICATES_PATH, { preHandler: guard }, async (request, reply) => {
    const key = await routineKey(request, reply);
    if (!key) return reply;
    try {
      const latest = await versions.latest(key);
      if (!latest) return reply.code(404).send({ error: 'routine-not-found' });
      if (!isCopyable(latest.document)) {
        return reply.code(500).send({ error: 'routine-unreadable' });
      }
      const id = randomUUID();
      const now = new Date().toISOString();
      await versions.create(
        { ...key, routineId: id },
        { ...latest.document, id, createdAt: now, updatedAt: now },
      );
      return reply.code(201).send({ id, version: 1 });
    } catch (error) {
      if (error instanceof RoutineUnreadableError) {
        return reply.code(500).send({ error: 'routine-unreadable' });
      }
      return reply.code(500).send({ error: 'save-failed' });
    }
  });

  // Stored PDFs first, file then record, so a failure leaves the routine and its PDFs in a
  // state the parent can delete again. Without a bucket there are no stored PDFs.
  app.delete(ROUTINE, { preHandler: deleteGuard }, async (request, reply) => {
    const key = await routineKey(request, reply);
    if (!key) return reply;
    try {
      // exists() does not read the documents, so an unreadable routine can be deleted too.
      if (!(await versions.exists(key))) {
        return reply.code(404).send({ error: 'routine-not-found' });
      }
      await options.pdfs?.removeRoutinePdfs(
        { accountId: key.accountId, childId: key.childId },
        key.routineId,
      );
      if (!(await versions.remove(key))) {
        return reply.code(404).send({ error: 'routine-not-found' });
      }
      return reply.code(204).send();
    } catch {
      return reply.code(500).send({ error: 'delete-failed' });
    }
  });

  app.get(`${ROUTINE}/versions`, { preHandler: readGuard }, async (request, reply) => {
    const key = await routineKey(request, reply);
    if (!key) return reply;
    try {
      const history = await versions.history(key);
      if (!history) return reply.code(404).send({ error: 'routine-not-found' });
      return reply.header('cache-control', NO_STORE).send({
        title: summaryOf(history[0]?.document).title,
        versions: history.map((v) => ({
          version: v.version,
          savedAt: v.savedAt.toISOString(),
          stepCount: summaryOf(v.document).stepCount,
          name: v.name,
        })),
      });
    } catch {
      return reply.code(500).send({ error: 'routine-unreadable' });
    }
  });

  // The old version stored again as the next one: history stays append-only (DM-03). Only on
  // the latest version, like an edit, so a restore on an older screen is refused.
  app.post(ROUTINE_RESTORE_PATH, { preHandler: guard }, async (request, reply) => {
    const key = await routineKey(request, reply);
    if (!key) return reply;
    const version = pathVersion(paramsOf(request)['version']);
    const baseVersion = restoreInput(request.body);
    if (version === undefined || baseVersion === undefined) {
      return reply.code(400).send({ error: 'invalid-restore' });
    }
    try {
      const latest = await versions.latest(key);
      if (!latest) return reply.code(404).send({ error: 'routine-not-found' });
      if (latest.version !== baseVersion) {
        return reply.code(409).send({ error: 'version-conflict', version: latest.version });
      }
      const old = await versions.version(key, version);
      if (!old) return reply.code(404).send({ error: 'version-not-found' });
      if (!isCopyable(old.document)) return reply.code(500).send({ error: 'routine-unreadable' });
      const next = { ...old.document, updatedAt: new Date().toISOString() };
      const stored = await versions.append(key, baseVersion, next);
      if (stored === 'not-found') return reply.code(404).send({ error: 'routine-not-found' });
      if (stored === 'conflict') {
        const now = await versions.latest(key);
        return reply.code(409).send({ error: 'version-conflict', version: now?.version ?? null });
      }
      return reply.code(201).send({ version: stored, restoredFrom: version });
    } catch (error) {
      if (error instanceof RoutineUnreadableError) {
        return reply.code(500).send({ error: 'routine-unreadable' });
      }
      return reply.code(500).send({ error: 'save-failed' });
    }
  });

  app.put(SNAPSHOT_NAME_PATH, { preHandler: guard }, async (request, reply) => {
    const key = await routineKey(request, reply);
    if (!key) return reply;
    const version = pathVersion(paramsOf(request)['version']);
    if (version === undefined) return reply.code(404).send({ error: 'version-not-found' });
    const name = snapshotName(request.body);
    if (name === undefined) return reply.code(400).send({ error: 'invalid-name' });
    try {
      const result = await versions.setName(key, version, name);
      if (result === 'not-found') return reply.code(404).send({ error: 'version-not-found' });
      if (result === 'name-taken') return reply.code(409).send({ error: 'snapshot-name-taken' });
      return reply.send({ version, name });
    } catch {
      return reply.code(500).send({ error: 'save-failed' });
    }
  });

  app.delete(SNAPSHOT_NAME_PATH, { preHandler: deleteGuard }, async (request, reply) => {
    const key = await routineKey(request, reply);
    if (!key) return reply;
    const version = pathVersion(paramsOf(request)['version']);
    try {
      if (version === undefined || !(await versions.clearName(key, version))) {
        return reply.code(404).send({ error: 'snapshot-not-found' });
      }
      return reply.code(204).send();
    } catch {
      return reply.code(500).send({ error: 'save-failed' });
    }
  });
}

/** Without the pipeline every library route answers 503, like the other routine routes. */
export function registerRoutineLibraryUnavailable(app: FastifyInstance): void {
  const unavailable = (_request: FastifyRequest, reply: FastifyReply) =>
    reply.code(503).send({ error: 'routines-unavailable' });
  app.get(ROUTINES_PATH, unavailable);
  app.delete(ROUTINE, unavailable);
  app.post(ROUTINE_DUPLICATES_PATH, unavailable);
  app.get(`${ROUTINE}/versions`, unavailable);
  app.post(ROUTINE_RESTORE_PATH, unavailable);
  app.put(SNAPSHOT_NAME_PATH, unavailable);
  app.delete(SNAPSHOT_NAME_PATH, unavailable);
}
