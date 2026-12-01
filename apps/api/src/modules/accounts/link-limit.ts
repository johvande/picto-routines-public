// Per-address limit on login links (S19-3, SEC-3): at most `max` links per address in a
// sliding window. Over the limit the link is not sent, and the client gets the same answer as
// always, so the limit tells nobody whether an address has an account. Better Auth already
// limits requests per client address; this stops one person from flooding a parent's inbox
// from many addresses. Addresses are kept only as SHA-256 digests, in memory: one API process
// (counts reset on restart, which only lets a few more links through).
import { createHash } from 'node:crypto';
import type { EmailSender } from './email.js';

export const MAGIC_LINKS_PER_ADDRESS = { max: 3, windowMs: 15 * 60 * 1000 } as const;

export interface LinkLimitOptions {
  max?: number;
  windowMs?: number;
  now?: () => number;
  log: (line: string) => void;
}

const digest = (email: string) =>
  createHash('sha256').update(email.normalize('NFC').trim().toLowerCase()).digest('base64url');

/** The sender, with login links limited per address. Other messages pass unchanged. */
export function limitMagicLinksPerAddress(sender: EmailSender, options: LinkLimitOptions) {
  const max = options.max ?? MAGIC_LINKS_PER_ADDRESS.max;
  const windowMs = options.windowMs ?? MAGIC_LINKS_PER_ADDRESS.windowMs;
  const now = options.now ?? Date.now;
  const sent = new Map<string, number[]>();

  const limited: EmailSender = {
    sendMagicLink(message) {
      const t = now();
      // Drop expired entries everywhere now and then, so the map does not grow without end.
      if (sent.size > 1000) {
        for (const [key, times] of sent) {
          if (times.every((s) => s <= t - windowMs)) sent.delete(key);
        }
      }
      const key = digest(message.to);
      const recent = (sent.get(key) ?? []).filter((s) => s > t - windowMs);
      if (recent.length >= max) {
        sent.set(key, recent);
        options.log('accounts: login link not sent (address limit)');
        return Promise.resolve();
      }
      sent.set(key, [...recent, t]);
      // A failed send does not count against the address, so a mail outage cannot lock a
      // parent out for the rest of the window once mail works again.
      return sender.sendMagicLink(message).catch((error: unknown) => {
        const times = sent.get(key);
        const i = times?.indexOf(t) ?? -1;
        if (times && i >= 0) times.splice(i, 1);
        throw error;
      });
    },
    sendAccountDeleted: (message) => sender.sendAccountDeleted(message),
    sendInactivityWarning: (message) => sender.sendInactivityWarning(message),
  };
  return limited;
}
