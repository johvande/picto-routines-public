// Pure helper of the no-network guard (no-network.ts): decides whether a net.Socket#connect
// call goes to the test database. Kept apart so the guard test can use it without
// installing the guard itself.

const DEFAULT_PG_PORT = 5432;

interface Target {
  host: string;
  port: number;
}

function targetOf(args: readonly unknown[]): Target | undefined {
  // net.createConnection (used by http.request) passes its normalised args as one array.
  if (Array.isArray(args[0])) return targetOf(args[0] as unknown[]);
  const [first, second] = args;
  if (typeof first === 'object' && first !== null) {
    const { port, host, path } = first as { port?: unknown; host?: unknown; path?: unknown };
    // A Unix socket has a string path; http.request passes `path: null` for TCP.
    if (path !== undefined && path !== null) return undefined;
    return { port: Number(port), host: typeof host === 'string' ? host : 'localhost' };
  }
  if (typeof first === 'number' || typeof first === 'string') {
    return { port: Number(first), host: typeof second === 'string' ? second : 'localhost' };
  }
  return undefined;
}

// Ports of HTTP servers a test started itself on 127.0.0.1 (the embedder's transport tests),
// and every connect the guard saw. Kept on globalThis so the setup file and the test file
// share them whatever module instance each one loaded.
interface TestServerState {
  ports: Map<number, number>;
  connects: Target[];
}
const STATE_KEY = Symbol.for('picto.noNetwork.testServers');
function state(): TestServerState {
  const g = globalThis as Record<symbol, TestServerState | undefined>;
  g[STATE_KEY] ??= { ports: new Map(), connects: [] };
  return g[STATE_KEY];
}

/** Allows connects to 127.0.0.1:`port` until the returned function is called. */
export function allowTestServer(port: number): () => void {
  const { ports } = state();
  ports.set(port, (ports.get(port) ?? 0) + 1);
  return () => {
    const n = (ports.get(port) ?? 1) - 1;
    if (n > 0) ports.set(port, n);
    else ports.delete(port);
  };
}

/** True only for a TCP connect to 127.0.0.1 on a port a test allowed. */
export function testServerAllowed(args: readonly unknown[]): boolean {
  const target = targetOf(args);
  return target?.host === '127.0.0.1' && state().ports.has(target.port);
}

/** Records a connect attempt (allowed or not), for tests that check where a request went. */
export function recordConnect(args: readonly unknown[]): void {
  const target = targetOf(args);
  if (target) state().connects.push(target);
}

/** Every connect the guard saw in this test file, oldest first. */
export function recordedConnects(): readonly Target[] {
  return state().connects;
}

/** True only for a TCP connect to the host and port of `databaseUrl`. */
export function connectAllowed(args: readonly unknown[], databaseUrl: string | undefined): boolean {
  if (!databaseUrl) return false;
  let db: URL;
  try {
    db = new URL(databaseUrl);
  } catch {
    return false;
  }
  const target = targetOf(args);
  if (!target || !Number.isFinite(target.port)) return false;
  const port = db.port ? Number(db.port) : DEFAULT_PG_PORT;
  return target.port === port && target.host.toLowerCase() === db.hostname.toLowerCase();
}
