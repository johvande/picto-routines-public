import type { FastifyReply, FastifyRequest } from 'fastify';

/** Aborts when the parent goes away before the answer, so model calls stop (S11-10). */
export function abortOnClose(request: FastifyRequest, reply: FastifyReply): AbortSignal {
  const controller = new AbortController();
  reply.raw.once('close', () => {
    // HTTP/1.1 sets writableFinished after the response is flushed; HTTP/2 may only set
    // writableEnded. Either means the answer was sent, so the parent did not go away.
    if (!reply.raw.writableFinished && !reply.raw.writableEnded) controller.abort();
  });
  // Not request.raw.destroyed: Node destroys the IncomingMessage once its body is read, so
  // every request with a JSON body looked cancelled on a real server (inject does not).
  if (reply.raw.destroyed || request.raw.socket?.destroyed === true) controller.abort();
  return controller.signal;
}
