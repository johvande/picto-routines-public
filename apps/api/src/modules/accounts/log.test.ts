import { describe, expect, it } from 'vitest';
import { authLogger, redact } from './log.js';

describe('redact', () => {
  it('removes email addresses, URLs and tokens', () => {
    const text =
      'Failed for ouder.naam+tag@voorbeeld.be at https://app.example/v1/auth/magic-link/verify?token=abc ' +
      'token=AbCdEfGhIjKlMnOpQrStUvWxYz012345 and raw AbCdEfGhIjKlMnOpQrStUvWxYz012345';
    const out = redact(text);
    expect(out).not.toMatch(/voorbeeld|app\.example|AbCdEf|abc\b/);
    expect(out).toContain('[email]');
    expect(out).toContain('[url]');
    expect(out).toContain('[token]');
  });

  it('removes addresses with non-Latin letters', () => {
    expect(redact('user ζωή@παράδειγμα.gr failed')).toBe('user [email] failed');
  });

  it('keeps ordinary messages', () => {
    expect(redact('Rate limiting could not determine a client IP')).toBe(
      'Rate limiting could not determine a client IP',
    );
  });
});

describe('authLogger', () => {
  it('logs level and redacted message, and only the class name of errors', () => {
    const lines: string[] = [];
    const logger = authLogger((line) => lines.push(line));
    const error = new Error('duplicate key (email)=(ouder@example.org)');
    logger.log?.('error', 'Failed to create user ouder@example.org', error, {
      email: 'ouder@example.org',
    });
    expect(lines).toEqual(['accounts: better-auth error: Failed to create user [email] (Error)']);
  });

  it('logs warnings and errors only', () => {
    expect(authLogger(() => {}).level).toBe('warn');
  });
});
