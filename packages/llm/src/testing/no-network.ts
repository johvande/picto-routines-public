import dns from 'node:dns';
import net from 'node:net';

// Vitest setup file (vitest.config.ts): every outbound connection fails, so no test in
// this package can reach a model server or a hosted provider (ADR-0082 point 5).
// fetch is replaced and net.Socket#connect is patched, which also covers http, https,
// tls and undici, since they all connect through net.Socket.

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

// DNS goes through getaddrinfo, not a socket, so lookups are blocked on their own. Adapters
// call dns.promises.lookup through the module object at call time, so this patch reaches them.
dns.lookup = function blockedLookup(): never {
  throw new NetworkBlockedError('dns.lookup');
} as unknown as typeof dns.lookup;
dns.promises.lookup = async function blockedLookup(): Promise<never> {
  throw new NetworkBlockedError('dns.promises.lookup');
} as unknown as typeof dns.promises.lookup;

net.Socket.prototype.connect = function blockedConnect(): never {
  throw new NetworkBlockedError('net.Socket#connect');
};
