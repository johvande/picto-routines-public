// The laptop staging compose file (docs/staging.md). Static checks only: no containers.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { findOutsideCalls, findPublicPorts, parseComposeFile } from './compose-policy';

const text = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const staging = parseComposeFile(parse(text('../docker/compose.staging.yml')));
const raw = parse(text('../docker/compose.staging.yml')) as {
  services: Record<string, { profiles?: string[]; build?: unknown; image?: string }>;
};

const example = text('../docker/.env.staging.example');
const exampleKeys = new Set(
  example
    .split('\n')
    .map((line) => /^([A-Z0-9_]+)=/.exec(line)?.[1])
    .filter((key): key is string => key !== undefined),
);

const referenced = [
  ...text('../docker/compose.staging.yml').matchAll(/\$\{([A-Z0-9_]+)(?::[^}]*)?\}/g),
].map((match) => match[1] ?? '');

const service = (name: string) => {
  const def = staging.services[name];
  if (!def) throw new Error(`compose.staging.yml has no service ${name}`);
  return def;
};

describe('infra/docker/compose.staging.yml', () => {
  it('runs the site, the database and object storage by default', () => {
    expect(Object.keys(raw.services).sort()).toEqual([
      'api',
      'cloudflared',
      'embeddings',
      'llm',
      'postgres',
      's3',
      's3-init',
      'stt',
      'web',
    ]);
    expect(raw.services['cloudflared']?.profiles).toEqual(['tunnel']);
    expect(raw.services['llm']?.profiles).toEqual(['models']);
    expect(raw.services['embeddings']?.profiles).toEqual(['models']);
    expect(raw.services['stt']?.profiles).toEqual(['models']);
    expect(raw.services['api']?.profiles).toBeUndefined();
    expect(raw.services['web']?.profiles).toBeUndefined();
  });

  it('builds the app images and pins every other image', () => {
    expect(raw.services['api']?.build).toBeDefined();
    expect(raw.services['web']?.build).toBeDefined();
    expect(raw.services['cloudflared']?.build).toBeDefined();
    expect(raw.services['api']?.image).toBe('picto-routines-api:staging');
    expect(raw.services['web']?.image).toBe('picto-routines-web:staging');
    expect(raw.services['cloudflared']?.image).toBe('picto-routines-cloudflared:staging');
    const thirdParty = Object.entries(staging.services).filter(
      ([, def]) => def.build === undefined,
    );
    expect(thirdParty.map(([name]) => name).sort()).toEqual([
      'embeddings',
      'llm',
      'postgres',
      's3',
      's3-init',
      'stt',
    ]);
    for (const [name, def] of thirdParty) {
      expect(def.image, name).toMatch(/:[^:]+$/);
      expect(String(def.image), name).not.toMatch(/:(latest|main|master|nightly|edge|stable|dev)$/);
    }
  });

  it('publishes only the web port, on loopback', () => {
    expect(findPublicPorts(staging)).toEqual([]);
    expect(service('web').ports).toEqual(['127.0.0.1:8080:8080']);
    expect(service('api').ports).toBeUndefined();
    expect(service('postgres').ports).toBeUndefined();
  });

  it('has no hardcoded outside host; public and model URLs come from the env file', () => {
    const allowed = new Set([
      'environment.PICTO_TRUST_PROXY',
      'environment.PICTO_PUBLIC_URL',
      'environment.PICTO_LLM_BASE_URL',
      'environment.PICTO_EMBEDDINGS_BASE_URL',
      'environment.PICTO_STT_BASE_URL',
      'environment.PICTO_SMTP_HOST',
    ]);
    const outside = findOutsideCalls(staging);
    expect(outside.filter((hit) => !allowed.has(hit.field))).toEqual([]);
    expect(outside.every((hit) => hit.value === 'interpolated-value')).toBe(true);
  });

  it('turns basic auth on unless the env file says otherwise', () => {
    const web = JSON.stringify(service('web').environment);
    expect(web).toContain('STAGING_BASIC_AUTH:-on');
  });

  // Same as dev.yml (QA1-2): Ollama's 4096-token default silently cuts the 6.2k-token
  // nl-BE step prompt.
  it('gives the LLM a context window that holds the whole step prompt', () => {
    const env = (service('llm').environment ?? {}) as Record<string, unknown>;
    expect(Number(env['OLLAMA_CONTEXT_LENGTH'])).toBeGreaterThanOrEqual(16384);
  });

  it('keeps model services offline and expires leftover voice audio', () => {
    const stt = JSON.stringify(service('stt').environment);
    expect(stt).toContain('"HF_HUB_OFFLINE":"1"');
    const init = JSON.stringify(service('s3-init').command);
    expect(init).toContain('mc ilm rule add --prefix stt-audio/');
    expect(init).not.toMatch(/ollama pull|hf download|pip install/);
  });
});

describe('infra/docker/.env.staging.example', () => {
  it('defines every variable the compose file interpolates', () => {
    expect(exampleKeys.has('CLOUDFLARE_TUNNEL_TOKEN')).toBe(true);
    for (const key of referenced) {
      expect(exampleKeys.has(key), key).toBe(true);
    }
  });

  it('ships placeholders, not secrets, and basic auth defaults to on', () => {
    expect(example).toContain('STAGING_BASIC_AUTH=on');
    expect(example).toContain('PICTO_ENV=test');
    expect(example).toContain('PICTO_DEV_MAILBOX_PRINT_LINKS=1');
    expect(example).not.toMatch(/^[A-Z0-9_]+=(?!change-me)[A-Za-z0-9+/]{20,}$/m);
    expect(text('../../.gitignore')).toContain('!.env.staging.example');
  });
});

describe('staging Dockerfiles', () => {
  it('pin node and nginx and keep the API off NODE_ENV=production', () => {
    const api = text('../docker/api.Dockerfile');
    const web = text('../docker/web.Dockerfile');
    expect(api).toContain('FROM node:22.23.4-bookworm-slim');
    expect(web).toContain('FROM node:22.23.4-bookworm-slim');
    expect(web).toContain('FROM nginx:1.30.7-alpine');
    expect(api).not.toContain('NODE_ENV=production');
    expect(text('../docker/web-entrypoint.sh')).toContain('location /v1/');
    const v1 = text('../docker/web-entrypoint.sh');
    const block = v1.slice(v1.indexOf('location /v1/'), v1.indexOf('location = /sw.js'));
    expect(block).toContain('auth_basic off');
    expect(block).not.toContain('picto-auth.conf');
    const tunnel = text('../docker/cloudflared.Dockerfile');
    expect(tunnel).toContain('FROM cloudflare/cloudflared:2026.11.1');
    expect(text('../docker/cloudflared-entrypoint.sh')).toContain('--url http://web:8080');
    expect(text('../docker/cloudflared-entrypoint.sh')).toContain('CLOUDFLARE_TUNNEL_TOKEN');
  });
});
