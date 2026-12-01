import { describe, expect, it } from 'vitest';
import {
  ComposeFileError,
  findOutsideCalls,
  findPublicPorts,
  findUnpinnedImages,
  parseComposeFile,
  type ComposeService,
} from './compose-policy';

const compose = (services: Record<string, ComposeService>) => parseComposeFile({ services });

const reasons = (violations: { reason: string }[]) => violations.map((v) => v.reason);

describe('parseComposeFile', () => {
  it.each([
    ['a non-object', 42],
    ['a missing services map', {}],
    ['a service that is not a map', { services: { db: 'postgres' } }],
  ])('rejects %s', (_label, raw) => {
    expect(() => parseComposeFile(raw)).toThrow(ComposeFileError);
  });
});

describe('findOutsideCalls', () => {
  it('accepts URLs and hosts that point at other services or loopback', () => {
    const file = compose({
      db: { image: 'postgres:17' },
      app: {
        image: 'app:1.0',
        environment: {
          DATABASE_URL: 'postgres://u:p@db:5432/app',
          OLLAMA_HOST: '0.0.0.0:11434',
          MC_HOST_local: 'http://${KEY:?set it}:${SECRET:?run pnpm dev}@db:9000',
        },
        healthcheck: { test: ['CMD', 'curl', '-f', 'http://127.0.0.1:8000/health'] },
      },
    });
    expect(findOutsideCalls(file)).toEqual([]);
  });

  it.each<[string, ComposeService, string]>([
    [
      'an outside URL in env (map form)',
      { image: 'a:1', environment: { OPENAI_BASE_URL: 'https://api.openai.com/v1' } },
      'URL to outside host api.openai.com',
    ],
    [
      'an outside URL in env (list form)',
      { image: 'a:1', environment: ['HF_ENDPOINT=https://huggingface.co'] },
      'URL to outside host huggingface.co',
    ],
    [
      'an outside bare host in an endpoint key',
      { image: 'a:1', environment: { MISTRAL_HOST: 'api.mistral.ai:443' } },
      'endpoint on outside host api.mistral.ai',
    ],
    [
      'an endpoint taken from interpolation',
      { image: 'a:1', environment: { LLM_BASE_URL: '${LLM_BASE_URL}' } },
      'endpoint on outside host interpolated-value',
    ],
    [
      'a model pull in the command',
      { image: 'ollama/ollama:0.12.6', command: ['/bin/sh', '-c', 'ollama serve & ollama pull x'] },
      'downloads at runtime (ollama pull)',
    ],
    [
      'a model download in the entrypoint',
      { image: 'a:1', entrypoint: 'python -c "snapshot_download(\'x\')"' },
      'downloads at runtime (snapshot_download)',
    ],
    [
      'a package install in the command',
      { image: 'a:1', command: 'pip install foo && serve' },
      'downloads at runtime (pip install)',
    ],
    [
      'an outside URL in a health check',
      { image: 'a:1', healthcheck: { test: ['CMD', 'curl', 'https://example.com'] } },
      'URL to outside host example.com',
    ],
    ['host networking', { image: 'a:1', network_mode: 'host' }, 'shares the host network'],
    ['custom DNS', { image: 'a:1', dns: ['8.8.8.8'] }, 'custom name resolution'],
    [
      'Speaches without offline mode',
      {
        image: 'ghcr.io/speaches-ai/speaches:0.8.3-cpu',
        environment: {
          HF_HUB_DISABLE_TELEMETRY: '1',
          ENABLE_UI: 'false',
          GRADIO_ANALYTICS_ENABLED: 'False',
        },
      },
      'must be 1 to stop outside calls',
    ],
    [
      'MinIO with update checks on',
      {
        image: 'minio/minio:RELEASE.2025-09-07T16-13-09Z',
        environment: { MINIO_CALLHOME_ENABLE: 'off' },
      },
      'must be off to stop outside calls',
    ],
  ])('flags %s', (_label, service, reason) => {
    expect(reasons(findOutsideCalls(compose({ svc: service })))).toContain(reason);
  });
});

describe('findUnpinnedImages', () => {
  it('accepts explicit version tags, also on registries with ports', () => {
    const file = compose({
      a: { image: 'pgvector/pgvector:0.8.1-pg17' },
      b: { image: 'registry.local:5000/team/app:1.2.3' },
    });
    expect(findUnpinnedImages(file)).toEqual([]);
  });

  it.each<[string, ComposeService, string]>([
    ['no tag', { image: 'ollama/ollama' }, 'no version tag'],
    ['no tag behind a registry port', { image: 'registry.local:5000/app' }, 'no version tag'],
    ['latest', { image: 'minio/minio:latest' }, 'floating tag'],
    ['latest-cpu', { image: 'ghcr.io/speaches-ai/speaches:latest-cpu' }, 'floating tag'],
    ['main', { image: 'ghcr.io/ggml-org/whisper.cpp:main' }, 'floating tag'],
    ['a local build', { image: 'app:1', build: '.' }, 'builds an image locally'],
    ['no image', {}, 'no image'],
  ])('flags %s', (_label, service, reason) => {
    expect(reasons(findUnpinnedImages(compose({ svc: service })))).toContain(reason);
  });
});

describe('findPublicPorts', () => {
  it('accepts loopback bindings', () => {
    const file = compose({
      a: { image: 'a:1', ports: ['127.0.0.1:5432:5432', { host_ip: '127.0.0.1', target: 80 }] },
    });
    expect(findPublicPorts(file)).toEqual([]);
  });

  it.each([['5432:5432'], ['0.0.0.0:5432:5432'], [5432]])('flags %s', (port) => {
    expect(findPublicPorts(compose({ a: { image: 'a:1', ports: [port] } }))).toHaveLength(1);
  });
});
