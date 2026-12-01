// Logging for the accounts module. Logs never contain an email address, a token or a link
// (ADR-0083 point 6, OPS-01), so Better Auth's messages are redacted and its extra
// arguments (errors, request data) are reduced to an error class name.

const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi;
const TOKEN_PARAM = /\btoken=[^\s&]+/gi;
// Long runs of base64url characters: session tokens, link tokens, challenges.
const LONG_TOKEN = /\b[A-Za-z0-9_-]{24,}\b/g;

export function redact(text: string): string {
  return text
    .replace(URL_PATTERN, '[url]')
    .replace(EMAIL, '[email]')
    .replace(TOKEN_PARAM, '[token]')
    .replace(LONG_TOKEN, '[token]');
}

/** An error's class name for a log line: never its message, which may hold a key or content. */
export const errorName = (error: unknown): string =>
  error instanceof Error ? error.name : 'error';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** The shape of Better Auth's `logger` option. */
export interface AuthLoggerOptions {
  level: LogLevel;
  disableColors: boolean;
  log: (level: LogLevel, message: string, ...args: unknown[]) => void;
}

export function authLogger(log: (line: string) => void): AuthLoggerOptions {
  return {
    level: 'warn',
    disableColors: true,
    log(level, message, ...args) {
      const names = args.filter((a): a is Error => a instanceof Error).map((e) => e.name);
      const suffix = names.length > 0 ? ` (${names.join(', ')})` : '';
      log(`accounts: better-auth ${level}: ${redact(String(message))}${suffix}`);
    },
  };
}
