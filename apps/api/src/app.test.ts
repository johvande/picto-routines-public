import { afterAll, describe, expect, it } from 'vitest';
import { API_SECURITY_HEADERS, buildApp } from './app.js';
import { dependencyCheckers } from './health/adapters.js';
import type { CheckOutcome, DependencyChecker } from './health/dependencies.js';
import { loadConfig } from './config.js';

const fake = (name: string, outcome: CheckOutcome): DependencyChecker => ({
  name,
  check: () => Promise.resolve(outcome),
});

const STACK = ['postgres', 's3:symbols', 's3:private', 'llm', 'embeddings', 'stt'];

describe('GET /health', () => {
  const app = buildApp();

  afterAll(async () => {
    await app.close();
  });

  it('returns status ok', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });
});

describe('security headers (H-1)', () => {
  it('sends them on answers, on errors and on unknown paths', async () => {
    const app = buildApp();
    for (const url of ['/health', '/v1/routines', '/no-such-path']) {
      const res = await app.inject({ method: 'GET', url });
      for (const [name, value] of Object.entries(API_SECURITY_HEADERS)) {
        expect(res.headers[name], `${name} on ${url}`).toBe(value);
      }
    }
    await app.close();
  });

  it('keeps a value the route set itself', async () => {
    const app = buildApp();
    app.get('/own', (_request, reply) => reply.header('referrer-policy', 'same-origin').send('x'));
    const res = await app.inject({ method: 'GET', url: '/own' });
    expect(res.headers['referrer-policy']).toBe('same-origin');
    expect(res.headers['x-frame-options']).toBe('DENY');
    await app.close();
  });
});

describe('GET /v1/symbols/picker (S-23)', () => {
  it('answers 503 without a picker source and serves one when given', async () => {
    const none = buildApp();
    const res = await none.inject({ method: 'GET', url: '/v1/symbols/picker?locale=nl-BE' });
    expect(res.statusCode).toBe(503);
    await none.close();

    const app = buildApp({ symbolPicker: { list: () => Promise.resolve([]) } });
    const ok = await app.inject({ method: 'GET', url: '/v1/symbols/picker?locale=nl-BE' });
    expect(ok.json()).toEqual({ categories: [], results: [] });
    await app.close();
  });
});

describe('stored PDF routes (S-25)', () => {
  it('answer 503 pdfs-unavailable without the private bucket', async () => {
    const app = buildApp();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/children/6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d/pdfs',
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'pdfs-unavailable' });
    await app.close();
  });
});

describe('account routes (S-33)', () => {
  it('answer 503 account-unavailable without login', async () => {
    const app = buildApp();
    for (const url of ['/v1/account/export', '/v1/account/delete']) {
      const res = await app.inject({ method: 'POST', url });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ error: 'account-unavailable' });
    }
    await app.close();
  });
});

describe('GET /health/dependencies', () => {
  it('returns 200 and reports each dependency when all are up', async () => {
    const app = buildApp({ dependencyCheckers: STACK.map((name) => fake(name, { status: 'up' })) });
    const res = await app.inject({ method: 'GET', url: '/health/dependencies' });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ status: string; dependencies: Record<string, { status: string }> }>();
    expect(body.status).toBe('ok');
    expect(Object.keys(body.dependencies)).toEqual(STACK);
    expect(Object.values(body.dependencies).every((d) => d.status === 'up')).toBe(true);
    await app.close();
  });

  it('returns 503 when a dependency is down', async () => {
    const app = buildApp({
      dependencyCheckers: [
        fake('postgres', { status: 'up' }),
        fake('stt', { status: 'down', reason: 'model_missing' }),
      ],
    });
    const res = await app.inject({ method: 'GET', url: '/health/dependencies' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      status: 'degraded',
      dependencies: { stt: { status: 'down', reason: 'model_missing' } },
    });
    await app.close();
  });

  it('wires a checker for every stack dependency, unconfigured without env', async () => {
    const app = buildApp({ dependencyCheckers: dependencyCheckers(loadConfig({})) });
    const res = await app.inject({ method: 'GET', url: '/health/dependencies' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({
      status: 'degraded',
      dependencies: Object.fromEntries(STACK.map((name) => [name, { status: 'unconfigured' }])),
    });
    await app.close();
  });

  it('reports each real client as down when nothing listens (loopback port 1)', async () => {
    const closed = 'http://127.0.0.1:1';
    const config = loadConfig({
      PICTO_DATABASE_URL: 'postgres://picto:pw@127.0.0.1:1/picto',
      PICTO_S3_ENDPOINT: closed,
      PICTO_S3_ACCESS_KEY_ID: 'key',
      PICTO_S3_SECRET_ACCESS_KEY: 'secret-value',
      PICTO_LLM_BASE_URL: closed,
      PICTO_EMBEDDINGS_BASE_URL: closed,
      PICTO_STT_BASE_URL: closed,
    });
    const app = buildApp({ dependencyCheckers: dependencyCheckers(config), healthTimeoutMs: 1500 });
    const res = await app.inject({ method: 'GET', url: '/health/dependencies' });
    expect(res.statusCode).toBe(503);
    const body = res.json<{ dependencies: Record<string, { status: string; reason: string }> }>();
    for (const name of STACK) {
      expect(body.dependencies[name]?.status, name).toBe('down');
      expect(['unreachable', 'timeout'], name).toContain(body.dependencies[name]?.reason);
    }
    expect(res.body).not.toContain('secret-value');
    expect(res.body).not.toContain('pw@');
    await app.close();
  });
});
