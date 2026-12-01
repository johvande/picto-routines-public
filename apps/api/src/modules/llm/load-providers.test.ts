import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../config.js';
import {
  LLM_FIXTURES_DIR,
  PRIVACY_REGISTER_PATH,
  PROVIDERS_CONFIG_PATH,
  ProvidersGateError,
  loadProviders,
  selectProviders,
} from './index.js';

// S13-8: server.ts loads selectProviders(config.profile, config.llmProvidersConfigPath).
describe('providers config per PICTO_ENV (S13-8)', () => {
  it('uses the example in development and test, and the profile file in staging and production', () => {
    expect(selectProviders('development', undefined)).toBe(PROVIDERS_CONFIG_PATH);
    expect(selectProviders('test', undefined)).toBe(PROVIDERS_CONFIG_PATH);
    for (const profile of ['staging', 'production']) {
      expect(selectProviders(profile, undefined)).toBe(
        join(PROVIDERS_CONFIG_PATH, '..', `providers.${profile}.json`),
      );
    }
  });

  it('lets PICTO_LLM_PROVIDERS_CONFIG win in every profile', () => {
    const env = { PICTO_ENV: 'production', PICTO_LLM_PROVIDERS_CONFIG: '/etc/picto/llm.json' };
    const config = loadConfig(env);
    expect(selectProviders(config.profile, config.llmProvidersConfigPath)).toBe(
      '/etc/picto/llm.json',
    );
  });

  it.each(['staging', 'production'])('boots on the %s file with no hosted provider', async (p) => {
    const loaded = await loadProviders(selectProviders(p, undefined));
    expect(loaded.clearance.cleared).toEqual([]);
    expect(loaded.providers.filter((e) => e.id !== 'self-hosted' && e.enabled)).toEqual([]);
  });
});

// S-13 review, MUST-FIX 1: the API runs the provider gate on the providers config it actually
// loads (PICTO_LLM_PROVIDERS_CONFIG or the example) and refuses to boot on any finding.
// server.ts awaits loadProviders(loadConfig(process.env).llmProvidersConfigPath) before it
// listens; these tests call the same two functions.

const example = () =>
  JSON.parse(readFileSync(PROVIDERS_CONFIG_PATH, 'utf8')) as {
    selfHosted: Record<string, unknown>;
    fallbacks: Record<string, unknown>[];
  };

const SECRET_LOOKING = 'PICTO_OPENAI_API_KEY';

function tmpDir() {
  return mkdtempSync(join(tmpdir(), 'picto-providers-'));
}

/** A config file with OpenAI enabled, written to a temporary directory. */
function openAiEnabledFile(): string {
  const data = example();
  data.fallbacks = data.fallbacks.map((f) =>
    f['id'] === 'openai' ? { ...f, enabled: true, models: { 'nl-BE': 'placeholder-model' } } : f,
  );
  const path = join(tmpDir(), 'providers.json');
  writeFileSync(path, JSON.stringify(data));
  return path;
}

const COMPLETE_REGISTER = [
  '## 3. Processor register (PRV-04)',
  '',
  '| Processor | Provider ID | Purpose | Region | DPA/SCC | Endpoint hosts | Child data allowed |',
  '|---|---|---|---|---|---|---|',
  '| Self-hosted | `self-hosted` | AI processing | EU (own servers) | n/a | | Yes |',
  '| OpenAI | `openai` | LLM fallback | Non-EU (US) | Signed DPA and SCC, 2027-01-15 | | opt-in |',
  '',
  '## 4. Next',
].join('\n');

function registerFile(markdown = COMPLETE_REGISTER): string {
  const path = join(tmpDir(), 'privacy-requirements.md');
  writeFileSync(path, markdown);
  return path;
}

function fixturesDir(marker: { synthetic: boolean; recorded: boolean }): string {
  const dir = tmpDir();
  mkdirSync(join(dir, 'openai'));
  writeFileSync(join(dir, 'openai', 'exchanges.json'), JSON.stringify({ _fixture: marker }));
  return dir;
}

async function refusal(promise: Promise<unknown>): Promise<ProvidersGateError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProvidersGateError);
  return error as ProvidersGateError;
}

describe('providers gate at API boot (S-13 review)', () => {
  it('boots on the example config, the default without PICTO_LLM_PROVIDERS_CONFIG', async () => {
    const path = loadConfig({}).llmProvidersConfigPath;
    expect(path).toBeUndefined();
    const loaded = await loadProviders(path);
    expect(loaded.clearance.cleared).toEqual([]);
    expect(loaded.providers[0]).toEqual({ id: 'self-hosted', region: 'eu', enabled: true });
  });

  it('refuses to boot for a loaded config with an enabled provider and an incomplete row', async () => {
    const error = await refusal(loadProviders(openAiEnabledFile()));
    expect(error.message).toMatch(/openai: processor register row: region is UNVERIFIED/);
    expect(error.findings.every((f) => f.provider === 'openai')).toBe(true);
    // No values from the file: no model ID and no key variable name.
    expect(error.message).not.toContain('placeholder-model');
    expect(error.message).not.toContain(SECRET_LOOKING);
  });

  it('refuses to boot the same way when the file comes from PICTO_LLM_PROVIDERS_CONFIG', async () => {
    const path = loadConfig({
      PICTO_LLM_PROVIDERS_CONFIG: openAiEnabledFile(),
    }).llmProvidersConfigPath;
    expect(path).toBeDefined();
    const error = await refusal(loadProviders(path));
    expect(error.findings.map((f) => f.provider)).toContain('openai');
  });

  it('refuses a complete row while the fixtures are synthetic', async () => {
    const error = await refusal(
      loadProviders(openAiEnabledFile(), {
        registerPath: registerFile(),
        fixturesDir: fixturesDir({ synthetic: true, recorded: false }),
      }),
    );
    expect(error.findings).toEqual([
      {
        profile: 'loaded config',
        provider: 'openai',
        problem:
          'fixtures are synthetic or not recorded: re-record them against the real API first (S13-1)',
      },
    ]);
  });

  it('boots with a complete row and recorded fixtures, and clears the provider for the router', async () => {
    const loaded = await loadProviders(openAiEnabledFile(), {
      registerPath: registerFile(),
      fixturesDir: fixturesDir({ synthetic: false, recorded: true }),
    });
    expect(loaded.clearance.cleared).toEqual(['openai']);
    expect(loaded.providers.find((p) => p.id === 'openai')).toEqual({
      id: 'openai',
      region: 'non-eu',
      enabled: true,
    });
  });

  it('refuses a file that is not JSON without echoing its content', async () => {
    const path = join(tmpDir(), 'providers.json');
    writeFileSync(path, '{"apiKey": "sk-proj-AbCdEf0123456789"');
    const error = await loadProviders(path).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(String((error as Error).message)).toBe('providers config: not valid JSON');
  });

  it('reads the register and the fixtures from the repo by default', () => {
    expect(readFileSync(PRIVACY_REGISTER_PATH, 'utf8')).toMatch(/## 3\. Processor register/);
    expect(readFileSync(join(LLM_FIXTURES_DIR, 'openai', 'exchanges.json'), 'utf8')).toMatch(
      /"_fixture"/,
    );
  });

  it('shows a self-hosted host written on the register row as EU', async () => {
    const data = example();
    data.selfHosted = { ...data.selfHosted, baseUrl: 'https://llm.own-servers.example/v1' };
    const path = join(tmpDir(), 'providers.json');
    writeFileSync(path, JSON.stringify(data));
    const register = COMPLETE_REGISTER.replace(
      '| n/a | | Yes |',
      '| n/a | `llm.own-servers.example` | Yes |',
    );
    const loaded = await loadProviders(path, { registerPath: registerFile(register) });
    expect(loaded.providers[0]?.region).toBe('eu');
    expect(loaded.clearance.hosts['self-hosted']).toEqual(['llm.own-servers.example']);
  });
});
