// The compiled API (W-1, S05-11): `node dist/server.js`, the production start, runs under
// plain Node from the built packages (their dist/, never their TypeScript source). turbo
// builds dist/ before this package's tests (apps/api/turbo.json). Without the database the
// server boots with the routines off for the missing login; with PICTO_DATABASE_URL and
// PICTO_S3_* (pnpm test:db) the routines are on: a visitor gets 401, not 503.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { moduleMigrationSources, runMigrations } from './db/migrate.js';

const API_DIR = fileURLToPath(new URL('..', import.meta.url));
const SERVER = fileURLToPath(new URL('../dist/server.js', import.meta.url));
const BOOT_TIMEOUT_MS = 30_000;
const TEST_ONLY_AUTH_SECRET = 'test-only-auth-secret-not-for-any-real-deployment';
const PUBLIC_URL = 'http://localhost:5173';

interface Running {
  child: ChildProcess;
  port: number;
  /** stdout and stderr lines, IDs and fixed text only (ANL-01). */
  lines: string[];
}

let running: Running | undefined;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() =>
        typeof address === 'object' && address ? resolve(address.port) : reject(new Error('port')),
      );
    });
  });
}

/** The child's env: PATH and the given keys only, so no PICTO_* of this run leaks in. */
const childEnv = (env: Record<string, string>, port: number) => ({
  PATH: process.env['PATH'] ?? '',
  PICTO_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: String(port),
  ...env,
});

/** Starts `node dist/server.js` and waits until /health answers or the process ends. */
async function boot(env: Record<string, string>, attempt = 1): Promise<Running> {
  const port = await freePort();
  const child = spawn(process.execPath, [SERVER], {
    cwd: API_DIR,
    env: childEnv(env, port),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines: string[] = [];
  const collect = (chunk: Buffer) => lines.push(...chunk.toString('utf8').split('\n'));
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  running = { child, port, lines };
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      const log = lines.join('\n');
      if (attempt < 5 && /EADDRINUSE/.test(log)) {
        running = undefined;
        return boot(env, attempt + 1);
      }
      throw new Error(`dist/server.js exited with ${child.exitCode}:\n${log}`);
    }
    const ok = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(1000),
    }).then(
      (res) => res.ok,
      () => false,
    );
    if (ok) return running;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`dist/server.js did not answer /health:\n${lines.join('\n')}`);
}

async function stop(): Promise<void> {
  const current = running;
  running = undefined;
  if (!current || current.child.exitCode !== null || current.child.signalCode !== null) return;
  const exited = new Promise((resolve) => current.child.once('exit', resolve));
  current.child.kill('SIGTERM');
  const timer = setTimeout(() => current.child.kill('SIGKILL'), 5_000);
  await exited;
  clearTimeout(timer);
}

const routinesUrl = (port: number) =>
  `http://127.0.0.1:${port}/v1/children/${randomUUID()}/routines`;

beforeAll(() => {
  if (!existsSync(SERVER)) {
    throw new Error('apps/api/dist/server.js is missing: run pnpm build (turbo runs it first)');
  }
});
afterEach(stop);

describe('the compiled API under plain node (W-1)', () => {
  it('resolves the packages to their dist/ and loads the routines pipeline', () => {
    // Plain node, from apps/api like the start script: no tsx, no export conditions.
    const script = [
      "const llm = import.meta.resolve('@picto/llm');",
      "const pipeline = await import(new URL('./dist/routines-pipeline.js', `file://${process.cwd()}/`).href);",
      'console.log(JSON.stringify({ llm, factory: typeof pipeline.buildRoutinesPipeline }));',
    ].join('\n');
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: API_DIR,
      env: { PATH: process.env['PATH'] ?? '' },
      encoding: 'utf8',
      timeout: BOOT_TIMEOUT_MS,
    });
    expect(result.stderr).toBe('');
    const out = JSON.parse(result.stdout) as { llm: string; factory: string };
    expect(out.llm).toMatch(/\/packages\/llm\/dist\/index\.js$/);
    expect(out.factory).toBe('function');
  });

  it.each([[''], ['  ']])(
    'refuses to start with SMTP set and PICTO_ENV empty (%j) (S19-9)',
    (picto_env) => {
      const result = spawnSync(process.execPath, [SERVER], {
        cwd: API_DIR,
        env: {
          PATH: process.env['PATH'] ?? '',
          PICTO_ENV: picto_env,
          PICTO_SMTP_HOST: 'smtp.example.org',
          PICTO_SMTP_FROM: 'Picto <noreply@picto.example>',
          PICTO_SMTP_USER: 'test-user',
          PICTO_SMTP_PASSWORD: 'not-a-real-password',
        },
        encoding: 'utf8',
        timeout: BOOT_TIMEOUT_MS,
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        'api: not starting: PICTO_ENV must be set when PICTO_SMTP_HOST is',
      );
    },
  );

  it('boots without the database; the routines answer 503 for the missing login', async () => {
    const { port, lines } = await boot({});
    const res = await fetch(routinesUrl(port), { headers: { origin: PUBLIC_URL } });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'routines-unavailable' });
    expect(lines).toContain(
      'api: routines are off (needs login: PICTO_AUTH_SECRET and PICTO_DATABASE_URL)',
    );
  });
});

const databaseUrl = process.env['PICTO_DATABASE_URL'];
const s3Env = Object.fromEntries(
  Object.entries(process.env).filter(
    (entry): entry is [string, string] => entry[0].startsWith('PICTO_S3_') && !!entry[1],
  ),
);

if (databaseUrl && s3Env['PICTO_S3_ENDPOINT']) {
  describe('the compiled API with login, database and private bucket (W-1, database)', () => {
    const schema = `dist_boot_test_${randomBytes(6).toString('hex')}`;
    // The throwaway schema first; public holds the pgvector type (as in migrate.test.ts). The
    // server's pool gets the same search path through the connection options.
    const searchPath = `-c search_path=${schema},public`;
    const serverUrl = new URL(databaseUrl);
    serverUrl.searchParams.set('options', searchPath);

    beforeAll(async () => {
      const pool = new pg.Pool({
        connectionString: databaseUrl,
        options: searchPath,
        max: 1,
      });
      try {
        await pool.query(`CREATE SCHEMA ${schema}`);
        const client = await pool.connect();
        try {
          await runMigrations(client, moduleMigrationSources());
        } finally {
          client.release();
        }
      } finally {
        await pool.end();
      }
    });
    // The global teardown drops the schema (vitest.db-teardown.ts).
    afterAll(stop);

    it('registers the routines: a visitor gets 401, not 503 routines-unavailable', async () => {
      const { port, lines } = await boot({
        ...s3Env,
        PICTO_DATABASE_URL: serverUrl.href,
        PICTO_AUTH_SECRET: TEST_ONLY_AUTH_SECRET,
        PICTO_PUBLIC_URL: PUBLIC_URL,
      });
      const res = await fetch(routinesUrl(port), { headers: { origin: PUBLIC_URL } });
      expect(lines.filter((line) => line.includes('routines are off'))).toEqual([]);
      expect(res.status).toBe(401);
    });
  });
}
