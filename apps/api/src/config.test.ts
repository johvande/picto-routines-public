import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const stackEnv = {
  PICTO_DATABASE_URL: 'postgres://picto:pw@127.0.0.1:55432/picto',
  PICTO_S3_ENDPOINT: 'http://127.0.0.1:59000',
  PICTO_S3_REGION: 'us-east-1',
  PICTO_S3_ACCESS_KEY_ID: 'key',
  PICTO_S3_SECRET_ACCESS_KEY: 'secret',
  PICTO_S3_BUCKET_SYMBOLS: 'symbols',
  PICTO_S3_BUCKET_PRIVATE: 'private',
  PICTO_LLM_BASE_URL: 'http://127.0.0.1:51434',
  PICTO_LLM_MODEL: 'llm-model',
  PICTO_EMBEDDINGS_BASE_URL: 'http://127.0.0.1:51435',
  PICTO_EMBEDDINGS_MODEL: '',
  PICTO_STT_BASE_URL: 'http://127.0.0.1:58000',
  PICTO_STT_MODEL: ' stt-model ',
};

describe('loadConfig', () => {
  it('reads the local stack settings', () => {
    const config = loadConfig(stackEnv);
    expect(config.databaseUrl).toBe(stackEnv.PICTO_DATABASE_URL);
    expect(config.s3).toEqual({
      endpoint: 'http://127.0.0.1:59000',
      region: 'us-east-1',
      accessKeyId: 'key',
      secretAccessKey: 'secret',
      buckets: { symbols: 'symbols', private: 'private' },
    });
    expect(config.llm).toEqual({ baseUrl: 'http://127.0.0.1:51434', model: 'llm-model' });
    expect(config.embeddings).toEqual({ baseUrl: 'http://127.0.0.1:51435', model: undefined });
    expect(config.stt?.model).toBe('stt-model');
  });

  it('leaves everything unconfigured with an empty environment', () => {
    expect(loadConfig({})).toEqual({
      profile: 'development',
      databaseUrl: undefined,
      s3: undefined,
      llm: undefined,
      embeddings: undefined,
      stt: undefined,
      auth: undefined,
      llmProvidersConfigPath: undefined,
      smtp: undefined,
      llmTotalMax: 1000,
    });
  });

  it('reads the path of the LLM providers config from PICTO_LLM_PROVIDERS_CONFIG', () => {
    expect(
      loadConfig({ PICTO_LLM_PROVIDERS_CONFIG: ' /etc/picto/providers.json ' })
        .llmProvidersConfigPath,
    ).toBe('/etc/picto/providers.json');
  });

  describe('auth', () => {
    // Test-only value, not a secret.
    const secret = 'test-only-auth-secret-0123456789abcdef';

    it('is unconfigured without PICTO_AUTH_SECRET', () => {
      expect(loadConfig({ PICTO_PUBLIC_URL: 'https://app.example' }).auth).toBeUndefined();
    });

    it('reads the secret and the public URL, defaulting to the Vite dev server', () => {
      expect(loadConfig({ PICTO_AUTH_SECRET: secret }).auth).toEqual({
        secret,
        publicUrl: 'http://localhost:5173',
        aiKeySecret: secret,
      });
      expect(
        loadConfig({ PICTO_AUTH_SECRET: secret, PICTO_PUBLIC_URL: 'https://app.example/' }).auth
          ?.publicUrl,
      ).toBe('https://app.example');
    });

    it('refuses a short secret without echoing it', () => {
      expect(() => loadConfig({ PICTO_AUTH_SECRET: 'short-value' })).toThrow(
        /PICTO_AUTH_SECRET must be at least 32 characters/,
      );
      expect(() => loadConfig({ PICTO_AUTH_SECRET: 'short-value' })).not.toThrow(/short-value/);
    });

    describe('AI key secret (ADR-0089, H-4)', () => {
      const aiKeySecret = 'test-only-ai-key-secret-0123456789abcdef';

      it('reads PICTO_AI_KEY_SECRET apart from the login secret', () => {
        expect(
          loadConfig({ PICTO_AUTH_SECRET: secret, PICTO_AI_KEY_SECRET: aiKeySecret }).auth
            ?.aiKeySecret,
        ).toBe(aiKeySecret);
      });

      it.each(['development', 'test'])('falls back to the login secret in %s', (profile) => {
        expect(
          loadConfig({ PICTO_ENV: profile, PICTO_AUTH_SECRET: secret }).auth?.aiKeySecret,
        ).toBe(secret);
      });

      it.each(['staging', 'production'])('refuses to start without it in %s', (profile) => {
        expect(() => loadConfig({ PICTO_ENV: profile, PICTO_AUTH_SECRET: secret })).toThrow(
          `PICTO_AI_KEY_SECRET must be set in profile ${profile}`,
        );
        expect(
          loadConfig({
            PICTO_ENV: profile,
            PICTO_AUTH_SECRET: secret,
            PICTO_AI_KEY_SECRET: aiKeySecret,
          }).auth?.aiKeySecret,
        ).toBe(aiKeySecret);
      });

      it('refuses a short secret or the login secret, without echoing either', () => {
        const short = () =>
          loadConfig({ PICTO_AUTH_SECRET: secret, PICTO_AI_KEY_SECRET: 'short-value' });
        expect(short).toThrow(/PICTO_AI_KEY_SECRET must be at least 32 characters/);
        expect(short).not.toThrow(/short-value/);
        const same = () => loadConfig({ PICTO_AUTH_SECRET: secret, PICTO_AI_KEY_SECRET: secret });
        expect(same).toThrow(/must differ from PICTO_AUTH_SECRET/);
        expect(same).not.toThrow(secret);
      });
    });

    it('refuses a public URL that is not http or https', () => {
      expect(() => loadConfig({ PICTO_AUTH_SECRET: secret, PICTO_PUBLIC_URL: 'ftp://x' })).toThrow(
        /PICTO_PUBLIC_URL/,
      );
    });

    it.each(['true', '1', 'false', '0', 'off', '', '  '])(
      'refuses to start with BETTER_AUTH_TELEMETRY set to %j (ADR-0083 point 8)',
      (value) => {
        expect(() => loadConfig({ BETTER_AUTH_TELEMETRY: value })).toThrow(
          /BETTER_AUTH_TELEMETRY must not be set/,
        );
      },
    );

    it.each(['https://telemetry.example', '', 'x'])(
      'refuses to start with BETTER_AUTH_TELEMETRY_ENDPOINT set to %j',
      (value) => {
        expect(() => loadConfig({ BETTER_AUTH_TELEMETRY_ENDPOINT: value })).toThrow(
          /BETTER_AUTH_TELEMETRY_ENDPOINT must not be set/,
        );
      },
    );

    it('does not echo the telemetry value', () => {
      expect(() =>
        loadConfig({ BETTER_AUTH_TELEMETRY_ENDPOINT: 'https://telemetry.example' }),
      ).not.toThrow(/telemetry\.example/);
    });

    it('starts without any telemetry variable', () => {
      expect(() => loadConfig({})).not.toThrow();
    });
  });

  it('reads the deployment profile from PICTO_ENV', () => {
    expect(loadConfig({ PICTO_ENV: ' production ' }).profile).toBe('production');
  });

  it('needs endpoint and both keys for the object store', () => {
    expect(loadConfig({ ...stackEnv, PICTO_S3_SECRET_ACCESS_KEY: '' }).s3).toBeUndefined();
  });

  describe('smtp (SEC-3)', () => {
    const smtp = {
      PICTO_SMTP_HOST: 'smtp.example.org',
      PICTO_SMTP_FROM: 'picto-routines <noreply@picto.example>',
      PICTO_SMTP_USER: 'user',
      PICTO_SMTP_PASSWORD: 'not-a-real-password',
    };

    it('reads the server, with STARTTLS on 587 by default', () => {
      expect(loadConfig(smtp).smtp).toEqual({
        host: 'smtp.example.org',
        port: 587,
        security: 'starttls',
        from: 'picto-routines <noreply@picto.example>',
        auth: { user: 'user', pass: 'not-a-real-password' },
      });
    });

    it('uses TLS from the start on port 465', () => {
      expect(loadConfig({ ...smtp, PICTO_SMTP_PORT: '465' }).smtp?.security).toBe('tls');
    });

    it('refuses incomplete or broken settings, naming the variable only', () => {
      const fails = (env: Record<string, string>, message: RegExp) => {
        expect(() => loadConfig(env)).toThrow(message);
        try {
          loadConfig(env);
        } catch (error) {
          expect(String(error)).not.toContain('not-a-real-password');
        }
      };
      fails({ ...smtp, PICTO_SMTP_FROM: '' }, /PICTO_SMTP_FROM is required/);
      fails({ ...smtp, PICTO_SMTP_PORT: 'x' }, /PICTO_SMTP_PORT/);
      fails({ ...smtp, PICTO_SMTP_SECURITY: 'ssl' }, /PICTO_SMTP_SECURITY/);
      fails({ ...smtp, PICTO_SMTP_PASSWORD: '' }, /go together/);
      fails({ PICTO_SMTP_HOST: 'smtp.example.org', PICTO_SMTP_FROM: 'a@b.c' }, /required with TLS/);
    });

    it('allows a server without login only without TLS (a local relay)', () => {
      expect(
        loadConfig({
          PICTO_SMTP_HOST: '127.0.0.1',
          PICTO_SMTP_PORT: '2525',
          PICTO_SMTP_SECURITY: 'none',
          PICTO_SMTP_FROM: 'a@b.c',
        }).smtp?.auth,
      ).toBeUndefined();
    });
  });
});
