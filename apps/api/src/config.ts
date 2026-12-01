import type { SmtpConfig } from './modules/accounts/index.js';

// API settings from the environment. `pnpm dev` sets these from the local stack
// (infra/src/dev-env.ts). A missing setting leaves that dependency unconfigured.

export interface S3Config {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  buckets: { symbols: string; private: string };
}

export interface ModelServerConfig {
  baseUrl: string;
  model: string | undefined;
}

export interface AuthConfig {
  /** Better Auth signing secret (PICTO_AUTH_SECRET). Never logged. */
  secret: string;
  /** Public origin of the web app; magic links and passkeys are bound to it (PICTO_PUBLIC_URL). */
  publicUrl: string;
  /**
   * Secret that encrypts the parents' own AI keys (PICTO_AI_KEY_SECRET, ADR-0089, H-4). Kept
   * apart from the login secret, so rotating one does not touch the other. Only the
   * development and test profiles may fall back to the login secret. Never logged.
   */
  aiKeySecret: string;
}

export interface ApiConfig {
  /** Deployment profile in config/symbol-sets.json, from PICTO_ENV. */
  profile: string;
  databaseUrl: string | undefined;
  s3: S3Config | undefined;
  llm: ModelServerConfig | undefined;
  embeddings: ModelServerConfig | undefined;
  stt: ModelServerConfig | undefined;
  /** Login (accounts module); undefined without PICTO_AUTH_SECRET. */
  auth: AuthConfig | undefined;
  /**
   * LLM providers config of the router (PICTO_LLM_PROVIDERS_CONFIG); undefined means
   * config/providers.example.json.
   */
  llmProvidersConfigPath: string | undefined;
  /**
   * Email over SMTP (SEC-3); undefined without PICTO_SMTP_HOST. Without it, login uses the dev
   * mailbox in the development and test profiles and is off elsewhere.
   */
  smtp: SmtpConfig | undefined;
  /**
   * LLM calls per quota window across all accounts (SEC-4, PICTO_LLM_TOTAL_MAX). The window is
   * the per-account one in the providers config (a day). Stops many accounts from running up
   * the GPU or provider cost; each account keeps its own limit too.
   */
  llmTotalMax: number;
}

/** Default total cap: five times the placeholder per-account limit of 200 a day. */
export const DEFAULT_LLM_TOTAL_MAX = 1000;

const MIN_AUTH_SECRET_LENGTH = 32;
const DEV_PUBLIC_URL = 'http://localhost:5173';

/** Profiles that may encrypt AI keys with the login secret when PICTO_AI_KEY_SECRET is unset. */
const AI_KEY_SECRET_FALLBACK_PROFILES = new Set(['development', 'test']);

function aiKeySecret(value: string | undefined, authSecret: string, profile: string): string {
  // Messages name the variable only, never the value.
  if (value === undefined) {
    if (AI_KEY_SECRET_FALLBACK_PROFILES.has(profile)) return authSecret;
    throw new Error(`PICTO_AI_KEY_SECRET must be set in profile ${profile}`);
  }
  if (value.length < MIN_AUTH_SECRET_LENGTH) {
    throw new Error(`PICTO_AI_KEY_SECRET must be at least ${MIN_AUTH_SECRET_LENGTH} characters`);
  }
  if (value === authSecret) {
    throw new Error('PICTO_AI_KEY_SECRET must differ from PICTO_AUTH_SECRET');
  }
  return value;
}

function authConfig(
  secret: string | undefined,
  publicUrl: string | undefined,
  aiKeySecretValue: string | undefined,
  profile: string,
): AuthConfig | undefined {
  if (!secret) return undefined;
  // Messages name the variable only, never the value.
  if (secret.length < MIN_AUTH_SECRET_LENGTH) {
    throw new Error(`PICTO_AUTH_SECRET must be at least ${MIN_AUTH_SECRET_LENGTH} characters`);
  }
  let url: URL;
  try {
    url = new URL(publicUrl ?? DEV_PUBLIC_URL);
  } catch {
    throw new Error('PICTO_PUBLIC_URL is not a valid URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('PICTO_PUBLIC_URL must be an http or https URL');
  }
  return {
    secret,
    publicUrl: url.origin,
    aiKeySecret: aiKeySecret(aiKeySecretValue, secret, profile),
  };
}

type Env = Record<string, string | undefined>;

const SMTP_SECURITY = ['tls', 'starttls', 'none'] as const;

/** SMTP settings. Messages name the variable only, never the value. */
function smtpConfig(get: (key: string) => string | undefined): SmtpConfig | undefined {
  const host = get('PICTO_SMTP_HOST');
  if (!host) return undefined;
  const port = Number(get('PICTO_SMTP_PORT') ?? '587');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PICTO_SMTP_PORT must be a port number');
  }
  const security = get('PICTO_SMTP_SECURITY') ?? (port === 465 ? 'tls' : 'starttls');
  if (!(SMTP_SECURITY as readonly string[]).includes(security)) {
    throw new Error('PICTO_SMTP_SECURITY must be tls, starttls or none');
  }
  const from = get('PICTO_SMTP_FROM');
  if (!from) throw new Error('PICTO_SMTP_FROM is required with PICTO_SMTP_HOST');
  const user = get('PICTO_SMTP_USER');
  const pass = get('PICTO_SMTP_PASSWORD');
  if ((user === undefined) !== (pass === undefined)) {
    throw new Error('PICTO_SMTP_USER and PICTO_SMTP_PASSWORD go together');
  }
  if (!user && security !== 'none') {
    throw new Error('PICTO_SMTP_USER and PICTO_SMTP_PASSWORD are required with TLS');
  }
  return {
    host,
    port,
    from,
    security: security as SmtpConfig['security'],
    auth: user && pass ? { user, pass } : undefined,
  };
}

/** A whole number above zero, or undefined when unset. The message names the variable only. */
function positiveInt(value: string | undefined, key: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`${key} must be a whole number above 0`);
  return n;
}

export function loadConfig(env: Env): ApiConfig {
  const get = (key: string) => {
    const value = env[key]?.trim();
    return value ? value : undefined;
  };
  const modelServer = (baseUrlKey: string, modelKey: string) => {
    const baseUrl = get(baseUrlKey);
    return baseUrl ? { baseUrl, model: get(modelKey) } : undefined;
  };

  // Better Auth reads these variables itself and could then send usage data to an outside
  // service, even with telemetry off in our options (ADR-0083 point 8: no outside calls).
  // Any value is refused, also "false" or empty: nothing here may depend on how the
  // library parses them. Messages name the variable only, never the value.
  for (const key of ['BETTER_AUTH_TELEMETRY', 'BETTER_AUTH_TELEMETRY_ENDPOINT']) {
    if (env[key] !== undefined) throw new Error(`${key} must not be set`);
  }

  const endpoint = get('PICTO_S3_ENDPOINT');
  const accessKeyId = get('PICTO_S3_ACCESS_KEY_ID');
  const secretAccessKey = get('PICTO_S3_SECRET_ACCESS_KEY');
  const s3 =
    endpoint && accessKeyId && secretAccessKey
      ? {
          endpoint,
          region: get('PICTO_S3_REGION') ?? 'us-east-1',
          accessKeyId,
          secretAccessKey,
          buckets: {
            symbols: get('PICTO_S3_BUCKET_SYMBOLS') ?? 'symbols',
            private: get('PICTO_S3_BUCKET_PRIVATE') ?? 'private',
          },
        }
      : undefined;

  const profile = get('PICTO_ENV') ?? 'development';
  return {
    profile,
    databaseUrl: get('PICTO_DATABASE_URL'),
    s3,
    llm: modelServer('PICTO_LLM_BASE_URL', 'PICTO_LLM_MODEL'),
    embeddings: modelServer('PICTO_EMBEDDINGS_BASE_URL', 'PICTO_EMBEDDINGS_MODEL'),
    stt: modelServer('PICTO_STT_BASE_URL', 'PICTO_STT_MODEL'),
    auth: authConfig(
      get('PICTO_AUTH_SECRET'),
      get('PICTO_PUBLIC_URL'),
      get('PICTO_AI_KEY_SECRET'),
      profile,
    ),
    llmProvidersConfigPath: get('PICTO_LLM_PROVIDERS_CONFIG'),
    smtp: smtpConfig(get),
    llmTotalMax:
      positiveInt(get('PICTO_LLM_TOTAL_MAX'), 'PICTO_LLM_TOTAL_MAX') ?? DEFAULT_LLM_TOTAL_MAX,
  };
}
