import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { abortOnClose } from './abort-on-close.js';

// A real listening server: inject() never destroys the IncomingMessage, so it hid this bug.
let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function serve(onSignal: (signal: AbortSignal) => Promise<unknown>): Promise<string> {
  app = Fastify();
  app.post('/work', async (request, reply) => {
    // The real routes check auth and the database first; by then Node has destroyed the body.
    await new Promise((resolve) => setTimeout(resolve, 10));
    return onSignal(abortOnClose(request, reply));
  });
  return app.listen({ port: 0, host: '127.0.0.1' });
}

describe('abortOnClose on a real server', () => {
  it('does not abort a request whose JSON body was read', async () => {
    let held: AbortSignal | undefined;
    const url = await serve(async (signal) => {
      held = signal;
      return { aborted: signal.aborted };
    });
    const res = await fetch(`${url}/work`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'opstaan' }),
    });
    expect(await res.json()).toEqual({ aborted: false });
    expect(held?.aborted).toBe(false);
  });

  it('aborts when the client goes away before the answer', async () => {
    let attached!: () => void;
    const ready = new Promise<void>((resolve) => {
      attached = resolve;
    });
    let seen: Promise<boolean> | undefined;
    const url = await serve(async (signal) => {
      seen = new Promise((resolve) => {
        if (signal.aborted) {
          resolve(true);
          return;
        }
        signal.addEventListener('abort', () => resolve(true));
        setTimeout(() => resolve(false), 2000);
      });
      attached();
      await seen;
      return {};
    });
    const client = new AbortController();
    const pending = fetch(`${url}/work`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: client.signal,
    }).catch(() => undefined);
    await ready;
    client.abort();
    await pending;
    expect(await seen).toBe(true);
  });
});
