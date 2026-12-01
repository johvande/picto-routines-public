// Email delivery for login links (ADR-0083) and the account deletion confirmation (S-33). Only
// a dev mailbox exists: the real provider waits for A4 (open). Nothing here sends anything over
// the network.

export interface MagicLinkMessage {
  /** Recipient address. Never logged. */
  to: string;
  /** The login link. Never logged, except by the opt-in dev printout below. */
  url: string;
  /** Language of the message (BCP 47). */
  locale: string;
}

/**
 * The confirmation after an account was deleted (S-33, PRV-05). Address and language only: the
 * text is fixed per language, with no routine content, child names or other account data. The
 * wording comes with the real provider (ADR-0083 A4, open question S33-2).
 */
export interface AccountDeletedMessage {
  /** Recipient address, read before the purge. Never logged. */
  to: string;
  /** Language of the message (BCP 47). */
  locale: string;
}

/**
 * The warning before the inactivity purge (PRV-05, SEC-6): the date the account will be deleted
 * and a link to the login page. No routine content, no child names.
 */
export interface InactivityWarningMessage {
  /** Recipient address. Never logged. */
  to: string;
  locale: string;
  /** The login page of the web app. Logging in keeps the account. */
  loginUrl: string;
  deleteOn: Date;
}

export interface EmailSender {
  sendMagicLink(message: MagicLinkMessage): Promise<void>;
  sendAccountDeleted(message: AccountDeletedMessage): Promise<void>;
  sendInactivityWarning(message: InactivityWarningMessage): Promise<void>;
}

export interface DevMailboxOptions {
  log: (line: string) => void;
  /** Print the link to the local terminal. Only from `devMailboxPrintsLinks`. */
  printLinks?: boolean;
}

/** In-memory mailbox for development and tests (A5: no Mailpit container). */
export class DevMailbox implements EmailSender {
  readonly #messages: MagicLinkMessage[] = [];
  readonly #deleted: AccountDeletedMessage[] = [];
  readonly #warnings: InactivityWarningMessage[] = [];
  readonly #options: DevMailboxOptions;

  constructor(options: DevMailboxOptions) {
    this.#options = options;
  }

  sendMagicLink(message: MagicLinkMessage): Promise<void> {
    this.#messages.push({ ...message });
    const n = this.#messages.length;
    this.#options.log(`accounts: magic link queued in the dev mailbox (message ${n})`);
    if (this.#options.printLinks) {
      this.#options.log(`accounts: dev mailbox link (message ${n}, local only): ${message.url}`);
    }
    return Promise.resolve();
  }

  sendAccountDeleted(message: AccountDeletedMessage): Promise<void> {
    this.#deleted.push({ ...message });
    this.#options.log('accounts: account deletion notice queued in the dev mailbox');
    return Promise.resolve();
  }

  sendInactivityWarning(message: InactivityWarningMessage): Promise<void> {
    this.#warnings.push({ ...message });
    this.#options.log('accounts: inactivity warning queued in the dev mailbox');
    return Promise.resolve();
  }

  inactivityWarnings(): readonly InactivityWarningMessage[] {
    return this.#warnings.map((m) => ({ ...m }));
  }

  messages(): readonly MagicLinkMessage[] {
    return this.#messages.map((m) => ({ ...m }));
  }

  accountDeletedNotices(): readonly AccountDeletedMessage[] {
    return this.#deleted.map((m) => ({ ...m }));
  }

  latestFor(email: string): MagicLinkMessage | undefined {
    const wanted = email.toLowerCase();
    return this.#messages.findLast((m) => m.to.toLowerCase() === wanted);
  }

  clear(): void {
    this.#messages.length = 0;
    this.#deleted.length = 0;
    this.#warnings.length = 0;
  }
}

/**
 * Profiles that may print a login link. `development` is the laptop dev server.
 * `test` is the laptop staging stack (fixture symbols, docs/staging.md). Release profiles
 * never print. NODE_ENV=production never prints, whichever profile it is.
 */
const LINK_PRINT_PROFILES = new Set(['development', 'test']);

/**
 * Whether the dev mailbox may print login links: only with PICTO_DEV_MAILBOX_PRINT_LINKS=1
 * in the development or test profile, and never when NODE_ENV is production.
 */
export function devMailboxPrintsLinks(env: Record<string, string | undefined>): boolean {
  return (
    env['PICTO_DEV_MAILBOX_PRINT_LINKS'] === '1' &&
    LINK_PRINT_PROFILES.has(env['PICTO_ENV'] ?? '') &&
    env['NODE_ENV'] !== 'production'
  );
}
