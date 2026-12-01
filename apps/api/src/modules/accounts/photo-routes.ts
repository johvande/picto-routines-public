// HTTP routes for parent photos (S-26, PIC-09, BE-05). Upload, list and delete need the
// logged-in parent and their own child; upload also needs the routine consent (the routine
// consent gate, S20-6), while list and delete do not, so a parent can always see and erase
// their photos (PRV-05). Upload and delete also need our own Origin. The upload body is the image itself
// (`image/png` or `image/jpeg`), already cropped by the web app; the gate runs before the
// body is read. The file route needs no session: its signed, short-lived URL is the
// permission, like a bucket presigned URL (open question S26-1). Answers never name a file
// and nothing here logs: photos are personal data (ANL-01). Errors are fixed codes only.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from './auth-service.js';
import { ownChildGuard, routineConsentGuard } from './children-routes.js';
import { ChildNotFoundError, type ChildProfileStore } from './children.js';
import { PHOTO_MAX_BYTES, type PhotoService } from './photo-service.js';
import { PHOTO_FILES_PATH } from './photo-urls.js';

export const PHOTOS_PATH = '/v1/children/:childId/photos';
export const PHOTO_PATH = `${PHOTOS_PATH}/:photoId`;

export interface PhotoRoutesOptions {
  service: AuthService;
  children: ChildProfileStore;
  photos: PhotoService;
  /** Public origin of the web app (PICTO_PUBLIC_URL). */
  publicUrl: string;
}

const NO_STORE = 'private, no-store';
const params = (request: FastifyRequest) => request.params as Record<string, string | undefined>;

export function registerPhotoRoutes(app: FastifyInstance, options: PhotoRoutesOptions): void {
  const { photos } = options;
  const guard = routineConsentGuard(options.service, options.children, options.publicUrl);
  // Listing and deleting the parent's own photos need no current consent (PRV-05).
  const readGuard = ownChildGuard(options.service, options.children);
  const deleteGuard = ownChildGuard(options.service, options.children, options.publicUrl);
  /** The guard has checked the login; the handler reads the session user again. */
  const keyOf = async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await options.service.currentUser(request, reply);
    return user ? { accountId: user.id, childId: params(request)['childId'] ?? '' } : undefined;
  };

  void app.register(async (scope) => {
    // Only image bodies, as raw bytes, up to the limit. Other types answer 415.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser(
      /^image\//i,
      { parseAs: 'buffer', bodyLimit: PHOTO_MAX_BYTES },
      (_request, body, done) => done(null, body),
    );
    scope.setErrorHandler((error: { statusCode?: number }, _request, reply) => {
      if (error.statusCode === 413) return reply.code(413).send({ error: 'photo-too-large' });
      if (error.statusCode === 415) return reply.code(415).send({ error: 'unsupported-image' });
      if (error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500) {
        return reply.code(400).send({ error: 'invalid-photo' });
      }
      return reply.code(500).send({ error: 'photo-failed' });
    });

    scope.post(
      PHOTOS_PATH,
      // Before the body is read, so no photo is received for a request that will be refused.
      { onRequest: async (request, reply) => guard.call(scope, request, reply) },
      async (request, reply) => {
        const key = await keyOf(request, reply);
        if (!key) return reply.code(401).send({ error: 'login-required' });
        const body = request.body;
        if (!Buffer.isBuffer(body) || body.length === 0) {
          return reply.code(400).send({ error: 'empty-photo' });
        }
        try {
          const out = await photos.upload(
            key,
            new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
            request.headers['content-type'] ?? '',
          );
          if ('refused' in out) {
            const status =
              out.refused === 'unsupported-image' ? 415 : out.refused === 'photo-limit' ? 409 : 422;
            return reply.code(status).send({ error: out.refused });
          }
          return reply.code(201).header('cache-control', NO_STORE).send(out);
        } catch (error) {
          if (error instanceof ChildNotFoundError) {
            return reply.code(404).send({ error: 'child-not-found' });
          }
          return reply.code(500).send({ error: 'photo-failed' });
        }
      },
    );

    scope.get(PHOTOS_PATH, { preHandler: readGuard }, async (request, reply) => {
      const key = await keyOf(request, reply);
      if (!key) return reply.code(401).send({ error: 'login-required' });
      try {
        return reply.header('cache-control', NO_STORE).send({ photos: await photos.list(key) });
      } catch {
        return reply.code(500).send({ error: 'photo-failed' });
      }
    });

    scope.delete(PHOTO_PATH, { preHandler: deleteGuard }, async (request, reply) => {
      const key = await keyOf(request, reply);
      if (!key) return reply.code(401).send({ error: 'login-required' });
      try {
        const removed = await photos.remove(key, params(request)['photoId'] ?? '');
        return removed
          ? reply.code(204).send()
          : reply.code(404).send({ error: 'photo-not-found' });
      } catch {
        return reply.code(500).send({ error: 'delete-failed' });
      }
    });

    scope.get(PHOTO_FILES_PATH, async (request, reply) => {
      const query = (request.query ?? {}) as Record<string, unknown>;
      let out: Awaited<ReturnType<PhotoService['file']>>;
      try {
        out = await photos.file(params(request)['photoId'] ?? '', query['e'], query['s']);
      } catch {
        return reply.code(500).send({ error: 'photo-failed' });
      }
      if (out === 'invalid-signature') return reply.code(403).send({ error: 'invalid-signature' });
      if (out === 'not-found') return reply.code(404).send({ error: 'photo-not-found' });
      return reply
        .header('content-type', out.contentType)
        .header('cache-control', NO_STORE)
        .header('content-disposition', 'inline')
        .header('x-content-type-options', 'nosniff')
        .header('cross-origin-resource-policy', 'same-origin')
        .header('referrer-policy', 'no-referrer')
        .header('content-security-policy', "default-src 'none'")
        .send(Buffer.from(out.bytes.buffer, out.bytes.byteOffset, out.bytes.byteLength));
    });
  });
}

/** Without photo storage (no private bucket configured) every photo route answers 503. */
export function registerPhotosUnavailable(app: FastifyInstance): void {
  void app.register(async (scope) => {
    // Drop any body unkept, so the answer is always the 503.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_request, payload, done) => {
      payload.resume();
      done(null, undefined);
    });
    const unavailable = (_request: FastifyRequest, reply: FastifyReply) =>
      reply.code(503).send({ error: 'photos-unavailable' });
    scope.get(PHOTOS_PATH, unavailable);
    scope.post(PHOTOS_PATH, unavailable);
    scope.delete(PHOTO_PATH, unavailable);
    scope.get(PHOTO_FILES_PATH, unavailable);
  });
}
