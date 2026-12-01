// Email over SMTP (SEC-3, ADR-0083 A4). Provider-agnostic: any provider that offers SMTP with
// TLS works with settings only, so picking one (A4, Johan) needs no code. Plain-text messages
// in the account's language from packages/i18n; no HTML, no images, no tracking links. Nothing
// here logs an address, a link or a password: a failed send logs the error name only, and the
// caller sees a plain Error without the provider's text (which can quote the address).
import { createTranslator } from '@picto/i18n';
import nodemailer from 'nodemailer';
import type {
  AccountDeletedMessage,
  EmailSender,
  InactivityWarningMessage,
  MagicLinkMessage,
} from './email.js';
import { MAGIC_LINK_EXPIRES_IN_SECONDS } from './settings.js';

export interface SmtpConfig {
  host: string;
  port: number;
  /** Omitted for a server without login (only the loopback test mode allows that). */
  auth: { user: string; pass: string } | undefined;
  /** Sender address, `picto-routines <noreply@example.org>` or a bare address. */
  from: string;
  /**
   * `tls`: TLS from the first byte (port 465). `starttls`: plain connect, then STARTTLS is
   * required. `none`: no TLS, only for a server on this machine (tests, a local relay).
   */
  security: 'tls' | 'starttls' | 'none';
}

export interface OutgoingMail {
  from: string;
  to: string;
  subject: string;
  text: string;
}

/** The part of a nodemailer transport the sender uses; tests pass a fake. */
export interface MailTransport {
  sendMail(mail: OutgoingMail): Promise<unknown>;
}

/** A failed send, without the provider's message. */
export class EmailDeliveryError extends Error {
  override name = 'EmailDeliveryError';
  constructor(readonly causeName: string) {
    super('email could not be delivered');
  }
}

/** Subject and body of each message, in the account's language. */
export function composeMagicLink(message: MagicLinkMessage): { subject: string; text: string } {
  const t = createTranslator(message.locale);
  const body = t.t('email.magicLink.body', {
    url: message.url,
    minutes: Math.round(MAGIC_LINK_EXPIRES_IN_SECONDS / 60),
  });
  return {
    subject: t.t('email.magicLink.subject'),
    text: `${body}\n\n${t.t('email.signature')}\n`,
  };
}

export function composeAccountDeleted(message: AccountDeletedMessage): {
  subject: string;
  text: string;
} {
  const t = createTranslator(message.locale);
  return {
    subject: t.t('email.accountDeleted.subject'),
    text: `${t.t('email.accountDeleted.body')}\n\n${t.t('email.signature')}\n`,
  };
}

export function composeInactivityWarning(message: InactivityWarningMessage): {
  subject: string;
  text: string;
} {
  const t = createTranslator(message.locale);
  const body = t.t('email.inactivity.body', {
    deleteOn: t.intl.formatDate(message.deleteOn, {
      dateStyle: 'long',
      timeZone: 'Europe/Brussels',
    }),
    url: message.loginUrl,
  });
  return {
    subject: t.t('email.inactivity.subject'),
    text: `${body}\n\n${t.t('email.signature')}\n`,
  };
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

/** A nodemailer SMTP transport that refuses to send without TLS, except to this machine. */
export function createSmtpTransport(config: SmtpConfig): MailTransport {
  if (config.security === 'none' && !LOOPBACK_HOSTS.has(config.host)) {
    throw new Error('SMTP without TLS is only allowed to a server on this machine');
  }
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.security === 'tls',
    requireTLS: config.security === 'starttls',
    ignoreTLS: config.security === 'none',
    auth: config.auth,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    // No connection pool: login mails are rare, and each send opens and closes its connection.
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    logger: false,
    debug: false,
  });
  return { sendMail: (mail) => transport.sendMail(mail) };
}

export interface SmtpEmailSenderOptions {
  transport: MailTransport;
  from: string;
  log: (line: string) => void;
}

export class SmtpEmailSender implements EmailSender {
  readonly #options: SmtpEmailSenderOptions;

  constructor(options: SmtpEmailSenderOptions) {
    this.#options = options;
  }

  sendMagicLink(message: MagicLinkMessage): Promise<void> {
    return this.#send('magic link', message.to, composeMagicLink(message));
  }

  sendAccountDeleted(message: AccountDeletedMessage): Promise<void> {
    return this.#send('account deletion notice', message.to, composeAccountDeleted(message));
  }

  sendInactivityWarning(message: InactivityWarningMessage): Promise<void> {
    return this.#send('inactivity warning', message.to, composeInactivityWarning(message));
  }

  async #send(kind: string, to: string, content: { subject: string; text: string }) {
    try {
      await this.#options.transport.sendMail({ from: this.#options.from, to, ...content });
    } catch (error) {
      const name = error instanceof Error ? error.name : 'error';
      this.#options.log(`accounts: ${kind} email failed (${name})`);
      throw new EmailDeliveryError(name);
    }
    this.#options.log(`accounts: ${kind} email sent`);
  }
}
