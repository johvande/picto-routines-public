// A parent's own AI key (ADR-0089): encryption at rest, the in-memory store, the settings
// routes and the router's reader. The PostgreSQL store shares the row mapping; the migration
// is checked by the DB tests in CI.
import { PERSONAL_PROVIDER_IDS, type ConnectionCheck } from '@picto/llm';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import {
  AI_KEYS_TABLE,
  AI_KEY_PROVIDERS,
  CURRENT_AI_KEY_VERSION,
  OPT_IN_WORDING_VERSIONS,
  aiKeyCipher,
  aiKeyStore,
  createFakeAuthService,
  memoryAccountsDatabase,
  optInStore,
  registerAiKeyRoutes,
  type AuthUser,
  type RevealedAiKey,
} from './index.js';
import { deleteAccountMemory } from './repository.js';

const SECRET = 'test-secret-not-real-0123456789abcdef';
const PUBLIC_URL = 'http://localhost:5173';
const BASE = '/v1/settings/ai';
const CLAUDE_KEY = 'sk-ant-api03-test-key-not-real-abcd1234';
const GROK_KEY = 'xai-test-key-not-real-000000000000wxyz';

const parent = (id: string): AuthUser => ({
  id,
  email: `${id}@example.org`,
  emailVerified: true,
  locale: 'nl-BE',
  createdAt: new Date(0),
  lastLoginAt: null,
});

describe('AI key encryption', () => {
  it('round-trips, with a fresh IV each time', () => {
    const cipher = aiKeyCipher(SECRET);
    const a = cipher.seal('acc-1', 'anthropic', CLAUDE_KEY);
    const b = cipher.seal('acc-1', 'anthropic', CLAUDE_KEY);
    expect(a.iv.equals(b.iv)).toBe(false);
    expect(a.ciphertext.toString('utf8')).not.toContain('sk-ant');
    expect(cipher.open('acc-1', 'anthropic', a)).toBe(CLAUDE_KEY);
  });

  it('does not open for another account, another provider or another secret', () => {
    const cipher = aiKeyCipher(SECRET);
    const sealed = cipher.seal('acc-1', 'anthropic', CLAUDE_KEY);
    expect(cipher.open('acc-2', 'anthropic', sealed)).toBeNull();
    expect(cipher.open('acc-1', 'xai', sealed)).toBeNull();
    expect(aiKeyCipher(`${SECRET}-other`).open('acc-1', 'anthropic', sealed)).toBeNull();
  });

  it('records the secret version and refuses an unknown or changed version', () => {
    const sealed = aiKeyCipher(SECRET).seal('acc-1', 'anthropic', CLAUDE_KEY);
    expect(sealed.version).toBe(CURRENT_AI_KEY_VERSION);
    expect(aiKeyCipher(SECRET).open('acc-1', 'anthropic', { ...sealed, version: 2 })).toBeNull();
  });

  it('reads rows of an older version after a rotation and seals new rows with the new one', () => {
    const old = aiKeyCipher(SECRET).seal('acc-1', 'anthropic', CLAUDE_KEY);
    const rotated = aiKeyCipher({ current: 2, secrets: { 1: SECRET, 2: `${SECRET}-new` } });
    expect(rotated.open('acc-1', 'anthropic', old)).toBe(CLAUDE_KEY);
    const fresh = rotated.seal('acc-1', 'anthropic', CLAUDE_KEY);
    expect(fresh.version).toBe(2);
    expect(aiKeyCipher(SECRET).open('acc-1', 'anthropic', fresh)).toBeNull();
    expect(() => aiKeyCipher({ current: 3, secrets: { 1: SECRET } })).toThrow(/current version/);
  });

  it('keeps its provider list equal to the llm package', () => {
    expect([...AI_KEY_PROVIDERS]).toEqual([...PERSONAL_PROVIDER_IDS]);
  });
});

describe('AI key store (memory)', () => {
  const setup = () => {
    const db = memoryAccountsDatabase();
    return { db, store: aiKeyStore({ kind: 'memory', db }, SECRET) };
  };

  it('stores one key per account, replaces it, and never shows it in the summary', async () => {
    const { db, store } = setup();
    await store.save('acc-1', { provider: 'anthropic', model: 'claude-opus-5-5', key: CLAUDE_KEY });
    const summary = await store.save('acc-1', {
      provider: 'xai',
      model: 'grok-4.7',
      key: GROK_KEY,
    });
    expect(summary).toMatchObject({ provider: 'xai', model: 'grok-4.7', keyHint: 'wxyz' });
    expect(JSON.stringify(summary)).not.toContain(GROK_KEY);
    expect(db[AI_KEYS_TABLE]).toHaveLength(1);
    expect(JSON.stringify(db[AI_KEYS_TABLE])).not.toContain('xai-test-key');
    expect(await store.reveal('acc-1')).toEqual({
      provider: 'xai',
      model: 'grok-4.7',
      key: GROK_KEY,
    });
    expect(await store.reveal('acc-2')).toBeNull();
  });

  it('changes the model only, and removes the key', async () => {
    const { store } = setup();
    expect(await store.setModel('acc-1', 'claude-haiku-5-5')).toBeNull();
    await store.save('acc-1', { provider: 'anthropic', model: 'claude-opus-5-5', key: CLAUDE_KEY });
    expect(await store.setModel('acc-1', 'claude-haiku-5-5')).toMatchObject({
      model: 'claude-haiku-5-5',
    });
    expect(await store.remove('acc-1')).toBe(true);
    expect(await store.remove('acc-1')).toBe(false);
    expect(await store.summary('acc-1')).toBeNull();
  });

  it('goes with the account on account deletion', async () => {
    const { db, store } = setup();
    await store.save('acc-1', { provider: 'anthropic', model: 'claude-opus-5-5', key: CLAUDE_KEY });
    deleteAccountMemory(db, 'acc-1');
    expect(await store.summary('acc-1')).toBeNull();
  });
});

function routes(
  opts: { user?: AuthUser | null; check?: (k: RevealedAiKey) => Promise<ConnectionCheck> } = {},
) {
  const db = memoryAccountsDatabase();
  const store = aiKeyStore({ kind: 'memory', db }, SECRET);
  const optIns = optInStore({ kind: 'memory', db });
  const app = Fastify();
  const check = vi.fn(opts.check ?? (async () => ({ ok: true }) as ConnectionCheck));
  registerAiKeyRoutes(app, {
    service: createFakeAuthService(opts.user === undefined ? parent('parent-a') : opts.user),
    store,
    optIns,
    publicUrl: PUBLIC_URL,
    check,
  });
  const optIn = () =>
    optIns.record('parent-a', {
      optIn: 'non-eu-providers',
      granted: true,
      wordingVersion: OPT_IN_WORDING_VERSIONS['non-eu-providers'],
      locale: 'nl',
      revision: 0,
    });
  return { app, store, optIns, optIn, check };
}

const origin = { origin: PUBLIC_URL };
const claude = { provider: 'anthropic', model: 'claude-opus-5-5', key: CLAUDE_KEY };

describe('AI settings routes', () => {
  it('answers 401 without a login and 403 from another origin', async () => {
    const { app } = routes({ user: null });
    expect((await app.inject({ method: 'GET', url: BASE })).statusCode).toBe(401);
    const other = routes();
    const res = await other.app.inject({
      method: 'PUT',
      url: BASE,
      headers: { origin: 'https://evil.example' },
      payload: claude,
    });
    expect(res.statusCode).toBe(403);
  });

  it('lists Claude, Grok and Gemini with their models, no key stored, not active', async () => {
    const { app } = routes();
    const res = await app.inject({ method: 'GET', url: BASE });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const json = res.json();
    expect(json).toMatchObject({ key: null, nonEuAllowed: false, active: false });
    expect(json.providers.map((p: { id: string }) => p.id)).toEqual(['anthropic', 'xai', 'gemini']);
  });

  it('refuses to store a key before the non-EU opt-in', async () => {
    const { app, store } = routes();
    const res = await app.inject({ method: 'PUT', url: BASE, headers: origin, payload: claude });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'non-eu-opt-in-required' });
    expect(await store.summary('parent-a')).toBeNull();
  });

  it('stores the key after the opt-in and never sends it back', async () => {
    const { app, optIn } = routes();
    await optIn();
    const res = await app.inject({ method: 'PUT', url: BASE, headers: origin, payload: claude });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(CLAUDE_KEY);
    expect(res.json()).toMatchObject({
      key: { provider: 'anthropic', model: 'claude-opus-5-5', keyHint: '1234' },
      active: true,
    });
    const get = await app.inject({ method: 'GET', url: BASE });
    expect(get.body).not.toContain(CLAUDE_KEY);
  });

  it.each([
    [{ ...claude, model: 'grok-4.7' }, 'invalid-ai-key'],
    [{ ...claude, provider: 'openai' }, 'invalid-ai-key'],
    [{ ...claude, extra: 1 }, 'invalid-ai-key'],
    [{ ...claude, key: GROK_KEY }, 'key-format'],
    [{ provider: 'anthropic', model: 'claude-opus-5-5' }, 'key-required'],
  ])('refuses %j with %s, without echoing the key', async (payload, error) => {
    const { app, optIn } = routes();
    await optIn();
    const res = await app.inject({ method: 'PUT', url: BASE, headers: origin, payload });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error });
    expect(res.body).not.toContain('test-key-not-real');
  });

  it('trims a pasted key and changes the model without a new key', async () => {
    const { app, optIn, store } = routes();
    await optIn();
    await app.inject({
      method: 'PUT',
      url: BASE,
      headers: origin,
      payload: { ...claude, key: `  ${CLAUDE_KEY}\n` },
    });
    expect((await store.reveal('parent-a'))?.key).toBe(CLAUDE_KEY);
    const res = await app.inject({
      method: 'PUT',
      url: BASE,
      headers: origin,
      payload: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
    });
    expect(res.json().key).toMatchObject({ model: 'claude-sonnet-5-5' });
    expect((await store.reveal('parent-a'))?.key).toBe(CLAUDE_KEY);
  });

  it('tests the stored key and answers only a result code', async () => {
    const { app, optIn, check } = routes({
      check: async () => ({ ok: false, reason: 'invalid-key' }),
    });
    await optIn();
    expect(
      (await app.inject({ method: 'POST', url: `${BASE}/test`, headers: origin })).statusCode,
    ).toBe(404);
    await app.inject({ method: 'PUT', url: BASE, headers: origin, payload: claude });
    const res = await app.inject({ method: 'POST', url: `${BASE}/test`, headers: origin });
    expect(res.json()).toEqual({ ok: false, reason: 'invalid-key' });
    expect(check).toHaveBeenCalledWith({
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      key: CLAUDE_KEY,
    });
  });

  it('removes the key', async () => {
    const { app, optIn, store } = routes();
    await optIn();
    await app.inject({ method: 'PUT', url: BASE, headers: origin, payload: claude });
    const res = await app.inject({ method: 'DELETE', url: BASE, headers: origin });
    expect(res.json()).toMatchObject({ key: null, active: false });
    expect(await store.summary('parent-a')).toBeNull();
  });
});

describe('the router reader of createAccounts', () => {
  it('hands the key to the router only while the non-EU opt-in is on', async () => {
    const { createAccounts, DevMailbox } = await import('./index.js');
    const db = memoryAccountsDatabase();
    const accounts = createAccounts({
      database: { kind: 'memory', db },
      secret: SECRET,
      publicUrl: PUBLIC_URL,
      emailSender: new DevMailbox({ log: () => undefined }),
      log: () => undefined,
    });
    await accounts.aiKeys.save('parent-a', {
      provider: 'gemini',
      model: 'gemini-3.8-flash',
      key: 'AIzaTestKeyNotReal0000000000000000000000',
    });
    expect(await accounts.personalAiKeys.personalKey('parent-a')).toBeNull();
    const granted = await accounts.optIns.record('parent-a', {
      optIn: 'non-eu-providers',
      granted: true,
      wordingVersion: OPT_IN_WORDING_VERSIONS['non-eu-providers'],
      locale: 'nl',
      revision: 0,
    });
    expect(await accounts.personalAiKeys.personalKey('parent-a')).toMatchObject({
      provider: 'gemini',
    });
    await accounts.optIns.record('parent-a', {
      optIn: 'non-eu-providers',
      granted: false,
      wordingVersion: OPT_IN_WORDING_VERSIONS['non-eu-providers'],
      locale: 'nl',
      revision: granted.states['non-eu-providers'].revision,
    });
    expect(await accounts.personalAiKeys.personalKey('parent-a')).toBeNull();
  });
});
