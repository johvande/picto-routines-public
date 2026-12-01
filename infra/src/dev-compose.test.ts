// Checks on the real compose files (S-03). They parse the YAML; no container
// runtime is needed.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  findOutsideCalls,
  findPublicPorts,
  findUnpinnedImages,
  parseComposeFile,
  type ComposeFile,
} from './compose-policy';
import { apiEnvFromStack, BUCKETS, STACK_PORTS } from './dev-env';

const load = (path: string): ComposeFile =>
  parseComposeFile(parse(readFileSync(new URL(path, import.meta.url), 'utf8')));

const dev = load('../compose/dev.yml');
const models = load('../compose/models.yml');

const service = (name: string) => {
  const def = dev.services[name];
  if (!def) throw new Error(`dev.yml has no service ${name}`);
  return def;
};

const defaultServices = Object.entries(dev.services)
  .filter(([, def]) => def.profiles === undefined)
  .map(([name]) => name);

describe('infra/compose/dev.yml', () => {
  it('has PostgreSQL with pgvector, an S3 store, Ollama, embeddings and STT', () => {
    expect(defaultServices.sort()).toEqual(['embeddings', 'llm', 'postgres', 's3', 'stt']);
    expect(service('postgres').image).toMatch(/^pgvector\/pgvector:/);
    expect(service('s3').image).toMatch(/^pgsty\/silo:/);
    expect(service('llm').image).toMatch(/^ollama\/ollama:/);
    expect(service('embeddings').image).toMatch(/^ollama\/ollama:/);
    expect(service('stt').image).toMatch(/speaches/);
  });

  // Ollama's default context is 4096 tokens, and it drops the start of a longer prompt
  // without an error. The nl-BE parse-steps prompt (system text with 174 concepts plus the
  // few-shots) measured 6,195 tokens on qwen3:8b (27 Nov 2026): at 4096 the model never saw
  // the instructions or the concept list and answered with concepts copied from the
  // examples. 16384 leaves room for more concepts and longer locales.
  it('gives the LLM a context window that holds the whole step prompt', () => {
    const env = (service('llm').environment ?? {}) as Record<string, unknown>;
    expect(Number(env['OLLAMA_CONTEXT_LENGTH'])).toBeGreaterThanOrEqual(16384);
  });

  it('enables the pgvector extension on first start', () => {
    const sql = readFileSync(
      new URL('../compose/postgres/init/01-pgvector.sql', import.meta.url),
      'utf8',
    );
    expect(sql).toMatch(/CREATE EXTENSION IF NOT EXISTS vector;/);
    expect(service('postgres').ports).toBeDefined();
  });

  it('creates a public-read symbols bucket and a private bucket', () => {
    const init = service('s3-init');
    expect(init.profiles).toEqual(['init']);
    const script = JSON.stringify(init.command);
    expect(script).toContain(
      `mc mb --ignore-existing local/${BUCKETS.symbols} local/${BUCKETS.private}`,
    );
    expect(script).toContain(`mc anonymous set download local/${BUCKETS.symbols}`);
    expect(script).toContain(`mc anonymous set none local/${BUCKETS.private}`);
  });

  it('expires left-behind voice audio in the private bucket after 1 day (S27-8)', () => {
    const script = JSON.stringify(service('s3-init').command);
    // `stt-audio/` is AUDIO_KEY_PREFIX of packages/stt.
    expect(script).toContain(
      `mc ilm rule add --prefix stt-audio/ --expire-days 1 --noncurrent-expire-days 1 local/${BUCKETS.private}`,
    );
    // The rule set is replaced, not stacked, on every run; versioning is never switched on.
    expect(script).toContain(`mc ilm rule rm --all --force local/${BUCKETS.private}`);
    expect(script.indexOf(`mc ilm rule rm --all --force local/${BUCKETS.private}`)).toBeLessThan(
      script.indexOf('mc ilm rule add'),
    );
    expect(script).not.toMatch(/mc version enable/);
  });

  it('gives every long-running service a health check', () => {
    for (const name of defaultServices) {
      expect(service(name).healthcheck, name).toBeDefined();
    }
  });

  it('has no service that calls an outside API', () => {
    expect(findOutsideCalls(dev)).toEqual([]);
  });

  it('pins every image to an explicit version tag', () => {
    expect(findUnpinnedImages(dev)).toEqual([]);
  });

  it('binds every port to 127.0.0.1', () => {
    expect(findPublicPorts(dev)).toEqual([]);
  });

  it('publishes the host ports the API env points at', () => {
    const published = (name: keyof typeof STACK_PORTS) =>
      (service(name).ports as string[]).map((p) => Number(p.split(':')[1]));
    for (const name of Object.keys(STACK_PORTS) as (keyof typeof STACK_PORTS)[]) {
      expect(published(name), name).toContain(STACK_PORTS[name]);
    }
  });
});

describe('infra/compose/models.yml', () => {
  it('is the only place that downloads models, and the policy says so', () => {
    expect(Object.keys(models.services).sort()).toEqual([
      'embedding-model',
      'llm-model',
      'stt-model',
    ]);
    expect([...new Set(findOutsideCalls(models).map((v) => v.service))].sort()).toEqual([
      'embedding-model',
      'llm-model',
      'stt-model',
    ]);
    expect(findUnpinnedImages(models)).toEqual([]);
  });

  it('writes into the same named volumes the dev stack reads', () => {
    const volumeNames = (path: string) => {
      const raw = parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as {
        volumes: Record<string, { name?: string } | null>;
      };
      return Object.values(raw.volumes)
        .map((v) => v?.name)
        .filter((n): n is string => n !== undefined);
    };
    expect(volumeNames('../compose/models.yml').sort()).toEqual(
      volumeNames('../compose/dev.yml').sort(),
    );
  });
});

describe('API env from the stack', () => {
  it('uses every key that apps/api reads', () => {
    const config = readFileSync(new URL('../../apps/api/src/config.ts', import.meta.url), 'utf8');
    // The dev stack has no mail server (ADR-0083 A5): login links stay in the dev mailbox, so
    // the SMTP settings (SEC-3) are for real deployments only.
    const read = new Set(
      (config.match(/PICTO_[A-Z0-9_]+/g) ?? []).filter((key) => !key.startsWith('PICTO_SMTP_')),
    );
    expect(new Set(Object.keys(apiEnvFromStack({})))).toEqual(read);
  });
});
