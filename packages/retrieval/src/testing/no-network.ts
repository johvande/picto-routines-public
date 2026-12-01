import net from 'node:net';
import { connectAllowed, recordConnect, testServerAllowed } from './network-allow.js';

// Vitest setup file (vitest.config.ts): no test in this package can reach an embedding or
// model server. fetch always fails. net.Socket#connect (used by http, https, tls and
// undici too) fails unless it goes to the host and port of PICTO_DATABASE_URL, so the
// database tests can still reach the dev PostgreSQL, or to 127.0.0.1 on the port of an
// HTTP server the test started itself (allowTestServer).

export class NetworkBlockedError extends Error {
  constructor(what: string) {
    super(`Network access is blocked in tests (${what})`);
    this.name = 'NetworkBlockedError';
  }
}

// Lets no-network.test.ts prove the setup file ran, without importing this module itself.
(globalThis as Record<symbol, unknown>)[Symbol.for('picto.noNetwork')] = true;

globalThis.fetch = async () => {
  throw new NetworkBlockedError('fetch');
};

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(
  this: net.Socket,
  ...args: unknown[]
): net.Socket {
  recordConnect(args);
  if (!connectAllowed(args, process.env['PICTO_DATABASE_URL']) && !testServerAllowed(args)) {
    throw new NetworkBlockedError('net.Socket#connect');
  }
  return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
} as typeof connect;
