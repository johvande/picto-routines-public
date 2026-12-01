import dns from 'node:dns';
import net from 'node:net';

// Vitest setup file (vitest.config.ts): every outbound connection fails, so no test in this
// package can reach an STT server (ADR-0082 point 5). fetch is replaced and net.Socket#connect
// is patched, which also covers http, https, tls and undici. DNS lookups fail on their own.
//
// One exception, for the live STT test only: with PICTO_STT_LIVE=1 and PICTO_STT_BASE_URL on
// a loopback address with an explicit port, fetch and connects to exactly that address and
// port go through. Nothing else does, and without the flag nothing goes through at all.

export class NetworkBlockedError extends Error {
  constructor(what: string) {
    super(`Network access is blocked in tests (${what})`);
    this.name = 'NetworkBlockedError';
  }
}

// Lets no-network.test.ts prove the setup file ran, without importing this module itself.
(globalThis as Record<symbol, unknown>)[Symbol.for('picto.noNetwork')] = true;

const LOOPBACK = new Set(['127.0.0.1', '::1', '[::1]']);

/** The live STT server's host and port, or undefined when the live test is off. */
function liveTarget(): { origin: string; host: string; port: number } | undefined {
  if (process.env['PICTO_STT_LIVE'] !== '1') return undefined;
  const url = URL.parse(process.env['PICTO_STT_BASE_URL'] ?? '');
  if (!url || url.protocol !== 'http:' || !LOOPBACK.has(url.hostname) || url.port === '') {
    return undefined;
  }
  return { origin: url.origin, host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port) };
}

const live = liveTarget();
const realFetch = globalThis.fetch;
const realConnect = net.Socket.prototype.connect;

globalThis.fetch = async (input, init) => {
  const raw = input instanceof Request ? input.url : String(input);
  if (live && URL.parse(raw)?.origin === live.origin) return realFetch(input, init);
  throw new NetworkBlockedError('fetch');
};

dns.lookup = function blockedLookup(): never {
  throw new NetworkBlockedError('dns.lookup');
} as unknown as typeof dns.lookup;
dns.promises.lookup = async function blockedLookup(): Promise<never> {
  throw new NetworkBlockedError('dns.promises.lookup');
} as unknown as typeof dns.promises.lookup;

/** Host and port of a connect call: `(options)` or `(port, host)`. */
function connectTarget(args: unknown[]): { host: unknown; port: unknown } {
  const [first, second] = args;
  if (typeof first === 'object' && first !== null) {
    const options = first as { host?: unknown; port?: unknown };
    return { host: options.host, port: options.port };
  }
  return { host: second, port: first };
}

net.Socket.prototype.connect = function guardedConnect(
  this: net.Socket,
  ...args: unknown[]
): net.Socket {
  const { host, port } = connectTarget(args);
  if (live && host === live.host && Number(port) === live.port) {
    return (realConnect as (...a: unknown[]) => net.Socket).apply(this, args);
  }
  throw new NetworkBlockedError('net.Socket#connect');
} as typeof realConnect;
