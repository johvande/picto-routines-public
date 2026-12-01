import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_TIMEOUT_MS, MIN_TIMEOUT_MS, parseProvidersConfig } from './config.js';
import { LlmConfigError } from './errors.js';

const examplePath = new URL('../../../config/providers.example.json', import.meta.url);
const example = (): Record<string, unknown> => JSON.parse(readFileSync(examplePath, 'utf8'));

function problems(data: unknown): string[] {
  try {
    parseProvidersConfig(data);
  } catch (e) {
    expect(e).toBeInstanceOf(LlmConfigError);
    return (e as LlmConfigError).problems;
  }
  throw new Error('expected LlmConfigError');
}

describe('providers config', () => {
  it('parses the example: self-hosted on, every LLM-02 fallback listed and off', () => {
    const config = parseProvidersConfig(example());
    expect(config.selfHosted).toMatchObject({
      id: 'self-hosted',
      enabled: true,
      region: 'eu',
      baseUrl: 'http://127.0.0.1:51434/v1',
    });
    expect(config.fallbacks.map((f) => f.id)).toEqual([
      'openrouter',
      'openai',
      'gemini',
      'anthropic',
      'mistral',
    ]);
    expect(config.fallbacks.every((f) => !f.enabled)).toBe(true);
    expect(Number.isInteger(config.seed)).toBe(true);
    expect(config.quota.llm.max).toBeGreaterThan(0);
  });

  it('reads selfHosted.thinking and refuses anything but true or false (QA1-3)', () => {
    const data = example();
    const self = data.selfHosted as Record<string, unknown>;
    expect(parseProvidersConfig(data).selfHosted.thinking).toBe(false);
    delete self.thinking;
    expect(parseProvidersConfig(data).selfHosted.thinking).toBeUndefined();
    self.thinking = 'off';
    expect(problems(data)).toEqual(['selfHosted.thinking: must be true or false']);
  });

  it('rejects unknown and duplicate provider IDs, and self-hosted as a fallback', () => {
    const data = example();
    data.fallbacks = [
      { id: 'acme', enabled: false, region: 'eu', models: {} },
      { id: 'openai', enabled: false, region: 'non-eu', models: {} },
      { id: 'openai', enabled: false, region: 'non-eu', models: {} },
      { id: 'self-hosted', enabled: false, region: 'eu', models: {} },
    ];
    expect(problems(data)).toEqual([
      'fallbacks[0].id: unknown provider "acme"',
      'fallbacks[2].id: duplicate provider "openai"',
      'fallbacks[3].id: self-hosted is always tried first and cannot be a fallback',
    ]);
  });

  it('rejects a bad region, models map and seed', () => {
    const data = example();
    data.seed = 1.5;
    data.selfHosted = { ...(data.selfHosted as object), region: 'us', models: { 'nl-BE': '' } };
    expect(problems(data)).toEqual([
      'seed: must be an integer',
      'selfHosted.region: must be "eu" or "non-eu"',
      'selfHosted.models.nl-BE: must be a non-empty string',
    ]);
  });

  it('refuses anything that looks like a credential: secrets never live in this file', () => {
    const data = example();
    data.fallbacks = [
      { id: 'openai', enabled: false, region: 'non-eu', models: {}, apiKey: 'x' },
      { id: 'mistral', enabled: false, region: 'eu', models: {}, auth: { token: 'y' } },
    ];
    expect(problems(data)).toEqual([
      'fallbacks[0].apiKey: credentials are not allowed in the providers config',
      'fallbacks[1].auth.token: credentials are not allowed in the providers config',
    ]);
  });

  it('refuses a self-hosted base URL with user info or a query string', () => {
    for (const baseUrl of ['http://user:pass@models.test/v1', 'http://models.test/v1?k=abc']) {
      const data = example();
      data.selfHosted = { ...(data.selfHosted as object), baseUrl };
      expect(problems(data)).toEqual([
        'selfHosted.baseUrl: must not carry user info, a query string or a fragment',
      ]);
    }
  });

  it('refuses Ollama cloud models on self-hosted, in any letter case (S03-6)', () => {
    const data = example();
    data.selfHosted = {
      ...(data.selfHosted as object),
      models: { 'nl-BE': 'gpt-oss:120b-cloud', 'fr-BE': 'Big:1T-CLOUD', 'de-DE': 'model:Cloud' },
    };
    expect(problems(data)).toEqual([
      'selfHosted.models.nl-BE: cloud models are not allowed on self-hosted',
      'selfHosted.models.fr-BE: cloud models are not allowed on self-hosted',
      'selfHosted.models.de-DE: cloud models are not allowed on self-hosted',
    ]);
  });
});

describe('hosted fallback settings (S-13)', () => {
  const configDir = new URL('../../../config/', import.meta.url);
  const providerFiles = readdirSync(configDir).filter((f) => /^providers\..+\.json$/.test(f));

  it('has a providers config per deployment profile plus the example', () => {
    expect(providerFiles.sort()).toEqual([
      'providers.dev-mac.json',
      'providers.example.json',
      'providers.production.json',
      'providers.staging.json',
    ]);
  });

  // QA1-4: the demo runs against the Mac's own Ollama (GPU); the compose container is CPU only.
  it('providers.dev-mac.json points at the Mac Ollama on loopback, thinking off', () => {
    const config = parseProvidersConfig(
      JSON.parse(readFileSync(new URL('providers.dev-mac.json', configDir), 'utf8')),
    );
    expect(config.selfHosted).toMatchObject({
      enabled: true,
      region: 'eu',
      baseUrl: 'http://127.0.0.1:11434/v1',
      thinking: false,
      models: { 'nl-BE': 'qwen3-ctx16k' },
    });
    // The first call loads the model: 29 s cold for both stages on the Mac (QA1-4).
    expect(config.selfHosted.timeoutMs).toBeGreaterThanOrEqual(60_000);
  });

  it.each(providerFiles)('%s parses, with every hosted adapter disabled and non-EU', (file) => {
    const config = parseProvidersConfig(JSON.parse(readFileSync(new URL(file, configDir), 'utf8')));
    expect(config.fallbacks.map((f) => f.id).sort()).toEqual(
      ['anthropic', 'gemini', 'mistral', 'openai', 'openrouter'].sort(),
    );
    for (const f of config.fallbacks) {
      expect(f).toMatchObject({ enabled: false, region: 'non-eu' });
      expect(f.authEnv).toMatch(/^PICTO_[A-Z0-9_]+_API_KEY$/);
    }
  });

  it('reads authEnv, baseUrl and timeoutMs of a fallback', () => {
    const data = example();
    data.fallbacks = [
      {
        id: 'openai',
        enabled: true,
        region: 'non-eu',
        models: { 'nl-BE': 'm' },
        authEnv: 'PICTO_OPENAI_API_KEY',
        baseUrl: 'https://eu.example.test/v1',
        timeoutMs: 5000,
      },
    ];
    const registerHosts = { openai: ['eu.example.test'] };
    expect(parseProvidersConfig(data, { registerHosts }).fallbacks[0]).toEqual({
      id: 'openai',
      enabled: true,
      region: 'non-eu',
      models: { 'nl-BE': 'm' },
      authEnv: 'PICTO_OPENAI_API_KEY',
      baseUrl: 'https://eu.example.test/v1',
      timeoutMs: 5000,
    });
  });

  it('needs authEnv on an enabled fallback and refuses anything but a PICTO_ variable name', () => {
    const data = example();
    data.fallbacks = [
      { id: 'openai', enabled: true, region: 'non-eu', models: {} },
      {
        id: 'gemini',
        enabled: false,
        region: 'non-eu',
        models: {},
        authEnv: 'sk-test-key-not-real',
      },
      { id: 'anthropic', enabled: false, region: 'non-eu', models: {}, authEnv: 'HOME' },
    ];
    expect(problems(data)).toEqual([
      'fallbacks[0].authEnv: required when enabled',
      'fallbacks[1].authEnv: must name a PICTO_ environment variable (A-Z, 0-9, _)',
      'fallbacks[2].authEnv: must name a PICTO_ environment variable (A-Z, 0-9, _)',
    ]);
  });

  it('never echoes an authEnv value that might be a key', () => {
    const data = example();
    data.fallbacks = [
      { id: 'gemini', enabled: false, region: 'non-eu', models: {}, authEnv: 'test-key-not-real' },
    ];
    expect(problems(data).join(' ')).not.toContain('test-key-not-real');
  });

  it('refuses a non-https fallback base URL, user info, a query or a fragment', () => {
    for (const baseUrl of [
      'http://api.example.test/v1',
      'https://u:p@api.example.test/v1',
      'https://api.example.test/v1?key=x',
      'https://api.example.test/v1#x',
      'not a url',
    ]) {
      const data = example();
      data.fallbacks = [{ id: 'openai', enabled: false, region: 'non-eu', models: {}, baseUrl }];
      expect(problems(data)).toEqual([
        'fallbacks[0].baseUrl: must be an https URL without user info, query string or fragment',
      ]);
    }
  });

  it('refuses a bad fallback timeout', () => {
    const data = example();
    data.fallbacks = [{ id: 'openai', enabled: false, region: 'non-eu', models: {}, timeoutMs: 0 }];
    expect(problems(data)).toEqual(['fallbacks[0].timeoutMs: must be a positive integer']);
  });
});

describe('endpoints, timeouts and values (S-13 review)', () => {
  const HOSTED = ['openrouter', 'openai', 'gemini', 'anthropic', 'mistral'] as const;
  const fallback = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    enabled: false,
    region: 'non-eu',
    models: {},
    ...extra,
  });

  it('stores the parsed URL (href), not the raw string', () => {
    const data = example();
    data.selfHosted = { ...(data.selfHosted as object), baseUrl: 'HTTP://127.0.0.1:51434/v1' };
    data.fallbacks = [fallback('openai', { baseUrl: 'https://API.OPENAI.COM/v1' })];
    const config = parseProvidersConfig(data);
    expect(config.selfHosted.baseUrl).toBe('http://127.0.0.1:51434/v1');
    expect(config.fallbacks[0]?.baseUrl).toBe('https://api.openai.com/v1');
  });

  it.each(HOSTED)('%s: refuses a foreign base URL host at config load', (id) => {
    const data = example();
    data.fallbacks = [fallback(id, { baseUrl: 'https://eu-proxy.example.test/v1' })];
    expect(problems(data)).toEqual([
      'fallbacks[0].baseUrl: host is not the adapter default and not on its processor register row',
    ]);
  });

  it.each(HOSTED)('%s: accepts a host written on its own register row only', (id) => {
    const data = example();
    data.fallbacks = [fallback(id, { baseUrl: 'https://eu-proxy.example.test/v1' })];
    const own = { [id]: ['eu-proxy.example.test'] };
    expect(parseProvidersConfig(data, { registerHosts: own }).fallbacks[0]?.baseUrl).toBe(
      'https://eu-proxy.example.test/v1',
    );
    const other = { [id === 'openai' ? 'mistral' : 'openai']: ['eu-proxy.example.test'] };
    expect(() => parseProvidersConfig(data, { registerHosts: other })).toThrow(LlmConfigError);
  });

  it('matches the exact host, port included', () => {
    const data = example();
    data.fallbacks = [fallback('openai', { baseUrl: 'https://api.openai.com:8443/v1' })];
    expect(problems(data)).toHaveLength(1);
    data.fallbacks = [fallback('openai', { baseUrl: 'https://api.openai.com.evil.test/v1' })];
    expect(problems(data)).toHaveLength(1);
  });

  it('accepts the adapter default host', () => {
    const data = example();
    data.fallbacks = [fallback('anthropic', { baseUrl: 'https://api.anthropic.com' })];
    expect(parseProvidersConfig(data).fallbacks[0]?.baseUrl).toBe('https://api.anthropic.com/');
  });

  it('clamps timeouts to the sane range', () => {
    const data = example();
    data.selfHosted = { ...(data.selfHosted as object), timeoutMs: 1 };
    data.fallbacks = [fallback('openai', { timeoutMs: 2 ** 40 })];
    const config = parseProvidersConfig(data);
    expect(config.selfHosted.timeoutMs).toBe(MIN_TIMEOUT_MS);
    expect(config.fallbacks[0]?.timeoutMs).toBe(MAX_TIMEOUT_MS);
    expect(MIN_TIMEOUT_MS).toBe(1000);
    expect(MAX_TIMEOUT_MS).toBe(120_000);
  });

  it.each([
    'sk-proj-AbCdEf0123456789',
    'sk-or-v1-0123456789abcdef0123456789abcdef',
    'sk-ant-api03-AbCdEf0123456789',
    'AIzaSyA0123456789abcdefghijklmnopqrstu',
    'Abcdefghijklmnopqrstuvwxyz012345',
    'Bearer abc',
  ])('refuses a model value that looks like a key, without echoing it (%#)', (value) => {
    const data = example();
    data.fallbacks = [fallback('openai', { models: { 'nl-BE': value } })];
    const found = problems(data);
    expect(found).toEqual(['fallbacks[0].models.nl-BE: looks like a credential; not allowed here']);
    expect(found.join(' ')).not.toContain(value);
  });

  it('refuses a base URL that carries something that looks like a key', () => {
    const data = example();
    data.fallbacks = [
      fallback('openai', { baseUrl: 'https://api.openai.com/sk-proj-AbCdEf0123456789/v1' }),
    ];
    const found = problems(data);
    expect(found).toEqual(['fallbacks[0].baseUrl: looks like a credential; not allowed here']);
    expect(found.join(' ')).not.toContain('AbCdEf');
  });

  it('refuses a model ID with characters a model ID does not have, without echoing it', () => {
    const data = example();
    data.selfHosted = { ...(data.selfHosted as object), models: { 'nl-BE': 'Tanden poetsen' } };
    const found = problems(data);
    expect(found).toEqual([
      'selfHosted.models.nl-BE: must be a model ID (letters, digits and . _ : / @ + -)',
    ]);
    expect(found.join(' ')).not.toContain('Tanden');
  });

  it('refuses a model ID longer than 120 characters, the routine provenance limit', () => {
    const longest = `m-${'a1.'.repeat(39)}b`;
    expect(longest).toHaveLength(120);
    const data = example();
    data.fallbacks = [fallback('openai', { models: { 'nl-BE': longest } })];
    expect(parseProvidersConfig(data).fallbacks[0]?.models['nl-BE']).toBe(longest);
    data.fallbacks = [fallback('openai', { models: { 'nl-BE': `${longest}c` } })];
    expect(problems(data)).toEqual([
      'fallbacks[0].models.nl-BE: must be a model ID (letters, digits and . _ : / @ + -)',
    ]);
  });

  it.each([
    'mistral-large-latest',
    'anthropic/claude-sonnet-5-5',
    'gpt-oss:20b',
    'meta-llama/llama-3.1-70b-instruct',
    'gemini-2.5-pro',
    'dev-llm-placeholder',
  ])('accepts the model ID %s', (model) => {
    const data = example();
    data.fallbacks = [fallback('openai', { models: { 'nl-BE': model } })];
    expect(parseProvidersConfig(data).fallbacks[0]?.models['nl-BE']).toBe(model);
  });
});

describe('prompt caching setting (llm-harness-spec section 6)', () => {
  const fallback = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    enabled: false,
    region: 'non-eu',
    models: {},
    ...extra,
  });

  it('is absent unless set, so the adapter default (on, 5m) applies', () => {
    const config = parseProvidersConfig(example());
    expect(config.fallbacks.every((f) => f.promptCache === undefined)).toBe(true);
  });

  it('accepts enabled and ttl on the anthropic fallback', () => {
    for (const promptCache of [
      { enabled: false, ttl: '5m' },
      { enabled: true, ttl: '1h' },
    ]) {
      const data = example();
      data.fallbacks = [fallback('anthropic', { promptCache })];
      expect(parseProvidersConfig(data).fallbacks[0]?.promptCache).toEqual(promptCache);
    }
  });

  it('refuses a malformed value', () => {
    for (const promptCache of [
      true,
      { enabled: 'yes', ttl: '5m' },
      { enabled: true, ttl: '24h' },
      { enabled: true },
      { enabled: true, ttl: '5m', extra: 1 },
    ]) {
      const data = example();
      data.fallbacks = [fallback('anthropic', { promptCache })];
      expect(problems(data)).toEqual([
        'fallbacks[0].promptCache: must be { enabled: true or false, ttl: "5m" or "1h" }',
      ]);
    }
  });

  it('refuses it on other fallbacks: only the anthropic adapter caches prompts', () => {
    for (const id of ['openrouter', 'openai', 'gemini', 'mistral']) {
      const data = example();
      data.fallbacks = [fallback(id, { promptCache: { enabled: true, ttl: '5m' } })];
      expect(problems(data)).toEqual([
        'fallbacks[0].promptCache: only supported on the anthropic fallback',
      ]);
    }
  });
});
