import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  apiEnvFromStack,
  completeStackEnv,
  GENERATED_KEYS,
  MODEL_KEYS,
  missingModelKeys,
  parseEnvFile,
  renderEnvFile,
  withStackEnv,
} from './dev-env';

const fakeHex = (bytes: number) => 'ab'.repeat(bytes);

describe('withStackEnv', () => {
  const stack = { PICTO_DEV_POSTGRES_PASSWORD: 'p@ss', PICTO_DEV_S3_ACCESS_KEY_ID: 'id' };

  it('adds the stack settings for the API to the process env', () => {
    const env = withStackEnv({ PATH: '/bin' }, stack);
    expect(env['PATH']).toBe('/bin');
    expect(env['PICTO_DATABASE_URL']).toBe(apiEnvFromStack(stack)['PICTO_DATABASE_URL']);
    expect(env['PICTO_S3_ACCESS_KEY_ID']).toBe('id');
  });

  it('keeps settings that are already in the process env', () => {
    const env = withStackEnv({ PICTO_DATABASE_URL: 'postgres://elsewhere/db' }, stack);
    expect(env['PICTO_DATABASE_URL']).toBe('postgres://elsewhere/db');
  });

  it('adds nothing without a stack env file', () => {
    expect(withStackEnv({ PATH: '/bin' }, undefined)).toEqual({ PATH: '/bin' });
  });

  it('skips empty stack values, so an unset model stays unset', () => {
    expect(withStackEnv({}, stack)['PICTO_LLM_MODEL']).toBeUndefined();
  });

  // QA1-4: the Mac GPU demo sets PICTO_LLM_PROVIDERS_CONFIG in the shell. The stack's empty
  // default must not overwrite it.
  it('keeps a providers file set in the shell', () => {
    const file = '/repo/config/providers.dev-mac.json';
    expect(withStackEnv({ PICTO_LLM_PROVIDERS_CONFIG: file }, stack)).toMatchObject({
      PICTO_LLM_PROVIDERS_CONFIG: file,
    });
  });

  it('is what `pnpm dev` and `pnpm dev:apps` give web and api', () => {
    const script = readFileSync(new URL('../scripts/dev.ts', import.meta.url), 'utf8');
    expect(script).toContain('withStackEnv(process.env');
    expect(script).not.toMatch(/\.\.\.process\.env,\s*\.\.\.env/);
  });
});

describe('completeStackEnv', () => {
  it('generates hex credentials and empty model keys on first run', () => {
    const { env, changed } = completeStackEnv({}, fakeHex);
    expect(changed).toBe(true);
    for (const key of GENERATED_KEYS) expect(env[key]).toMatch(/^(ab)+$/);
    expect(env['PICTO_DEV_S3_SECRET_ACCESS_KEY']?.length).toBeGreaterThanOrEqual(8);
    for (const key of MODEL_KEYS) expect(env[key]).toBe('');
  });

  it('generates the dev auth secret with 32 random bytes and passes it to the API', () => {
    const { env } = completeStackEnv({}, fakeHex);
    expect(env['PICTO_DEV_AUTH_SECRET']).toBe('ab'.repeat(32));
    expect(apiEnvFromStack(env)['PICTO_AUTH_SECRET']).toBe('ab'.repeat(32));
  });

  it('generates a separate AI key secret and passes it to the API (H-4)', () => {
    const { env } = completeStackEnv({}, fakeHex);
    expect(env['PICTO_DEV_AI_KEY_SECRET']).toBe('ab'.repeat(32));
    expect(apiEnvFromStack(env)['PICTO_AI_KEY_SECRET']).toBe('ab'.repeat(32));
  });

  it('adds a missing auth secret to an existing env file and keeps the other values', () => {
    const older = { ...completeStackEnv({}, fakeHex).env };
    delete older['PICTO_DEV_AUTH_SECRET'];
    const { env, changed } = completeStackEnv(older, (n) => 'cd'.repeat(n));
    expect(changed).toBe(true);
    expect(env['PICTO_DEV_AUTH_SECRET']).toBe('cd'.repeat(32));
    expect(env['PICTO_DEV_POSTGRES_PASSWORD']).toBe(older['PICTO_DEV_POSTGRES_PASSWORD']);
  });

  it('keeps existing values', () => {
    const first = completeStackEnv({}, fakeHex).env;
    const second = completeStackEnv({ ...first, PICTO_DEV_LLM_MODEL: 'm' }, () => 'new');
    expect(second.changed).toBe(false);
    expect(second.env['PICTO_DEV_POSTGRES_PASSWORD']).toBe(first['PICTO_DEV_POSTGRES_PASSWORD']);
    expect(second.env['PICTO_DEV_LLM_MODEL']).toBe('m');
  });
});

describe('env file round trip', () => {
  it('parses what it renders, including extra keys', () => {
    const env = {
      ...completeStackEnv({}, fakeHex).env,
      PICTO_DEV_STT_MODEL: 'org/model',
      OTHER: 'x',
    };
    expect(parseEnvFile(renderEnvFile(env))).toEqual(env);
  });

  it('skips comments, blank lines and lines without a key', () => {
    expect(parseEnvFile('# c\n\nA=1\n=2\nB = two words \r\n')).toEqual({ A: '1', B: 'two words' });
  });
});

describe('missingModelKeys', () => {
  it('lists model keys without a value', () => {
    expect(missingModelKeys({ PICTO_DEV_LLM_MODEL: 'm', PICTO_DEV_STT_MODEL: '' })).toEqual([
      'PICTO_DEV_EMBEDDING_MODEL',
      'PICTO_DEV_STT_MODEL',
    ]);
  });
});

describe('apiEnvFromStack', () => {
  it('points the API at loopback ports only', () => {
    const env = apiEnvFromStack(completeStackEnv({}, fakeHex).env);
    for (const [key, value] of Object.entries(env)) {
      if (key === 'PICTO_PUBLIC_URL') continue;
      if (value.includes('://')) expect(new URL(value).hostname, key).toBe('127.0.0.1');
    }
    // The web app's own origin. WebAuthn does not accept an IP address as relying party ID,
    // so passkeys need the loopback name `localhost` here instead of 127.0.0.1.
    expect(env['PICTO_PUBLIC_URL']).toBe('http://localhost:5173');
    expect(env['PICTO_S3_BUCKET_SYMBOLS']).toBe('symbols');
    expect(env['PICTO_S3_BUCKET_PRIVATE']).toBe('private');
  });
});
