// HTTP routes for stored PDFs (S-25, OFF-01, BE-05). List and delete need the logged-in parent
// and their own child, not the routine consent, so a parent can always see and erase their
// PDFs (PRV-05); delete also needs our own Origin. Saving is the routines module's export
// route. The file route needs no session: its signed, short-lived URL is the permission, like
// the photo file route (open question S26-1). The file name is fixed: never a routine title.
// Nothing here logs; errors are fixed codes only (ANL-01).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService } from './auth-service.js';
import { ownChildGuard } from './children-routes.js';
import type { ChildProfileStore } from './children.js';
import type { RoutinePdfService } from './pdf-service.js';
import { PDF_FILES_PATH } from './pdf-urls.js';

export const PDFS_PATH = '/v1/children/:childId/pdfs';
export const PDF_PATH = `${PDFS_PATH}/:pdfId`;

export interface PdfRoutesOptions {
  service: AuthService;
  children: ChildProfileStore;
  pdfs: RoutinePdfService;
  /** Public origin of the web app (PICTO_PUBLIC_URL). */
  publicUrl: string;
}

const NO_STORE = 'private, no-store';
const params = (request: FastifyRequest) => request.params as Record<string, string | undefined>;

export function registerPdfRoutes(app: FastifyInstance, options: PdfRoutesOptions): void {
  const { pdfs } = options;
  const readGuard = ownChildGuard(options.service, options.children);
  const deleteGuard = ownChildGuard(options.service, options.children, options.publicUrl);
  /** The guard has checked the login; the handler reads the session user again. */
  const keyOf = async (request: FastifyRequest, reply: FastifyReply) => {
    const user = await options.service.currentUser(request, reply);
    return user ? { accountId: user.id, childId: params(request)['childId'] ?? '' } : undefined;
  };

  app.get(PDFS_PATH, { preHandler: readGuard }, async (request, reply) => {
    const key = await keyOf(request, reply);
    if (!key) return reply.code(401).send({ error: 'login-required' });
    try {
      return reply.header('cache-control', NO_STORE).send({ pdfs: await pdfs.list(key) });
    } catch {
      return reply.code(500).send({ error: 'pdf-failed' });
    }
  });

  app.delete(PDF_PATH, { preHandler: deleteGuard }, async (request, reply) => {
    const key = await keyOf(request, reply);
    if (!key) return reply.code(401).send({ error: 'login-required' });
    try {
      const removed = await pdfs.remove(key, params(request)['pdfId'] ?? '');
      return removed ? reply.code(204).send() : reply.code(404).send({ error: 'pdf-not-found' });
    } catch {
      return reply.code(500).send({ error: 'delete-failed' });
    }
  });

  app.get(PDF_FILES_PATH, async (request, reply) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    let out: Awaited<ReturnType<RoutinePdfService['file']>>;
    try {
      out = await pdfs.file(params(request)['pdfId'] ?? '', query['e'], query['s']);
    } catch {
      return reply.code(500).send({ error: 'pdf-failed' });
    }
    if (out === 'invalid-signature') return reply.code(403).send({ error: 'invalid-signature' });
    if (out === 'not-found') return reply.code(404).send({ error: 'pdf-not-found' });
    return reply
      .header('content-type', 'application/pdf')
      .header('cache-control', NO_STORE)
      .header('content-disposition', 'inline; filename="routine.pdf"')
      .header('x-content-type-options', 'nosniff')
      .header('cross-origin-resource-policy', 'same-origin')
      .header('referrer-policy', 'no-referrer')
      .header('content-security-policy', "default-src 'none'")
      .send(Buffer.from(out.bytes.buffer, out.bytes.byteOffset, out.bytes.byteLength));
  });
}

/** Without the private bucket every stored PDF route answers 503. */
export function registerPdfsUnavailable(app: FastifyInstance): void {
  const unavailable = (_request: FastifyRequest, reply: FastifyReply) =>
    reply.code(503).send({ error: 'pdfs-unavailable' });
  app.get(PDFS_PATH, unavailable);
  app.delete(PDF_PATH, unavailable);
  app.get(PDF_FILES_PATH, unavailable);
}
