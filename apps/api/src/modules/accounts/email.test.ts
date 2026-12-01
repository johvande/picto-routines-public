import { describe, expect, it } from 'vitest';
import { DevMailbox, devMailboxPrintsLinks } from './email.js';

const message = {
  to: 'ouder@example.org',
  url: 'http://localhost:5173/v1/auth/magic-link/verify?token=AbCdEfGhIjKlMnOpQrStUvWxYz012345',
  locale: 'nl-BE',
};

describe('DevMailbox', () => {
  it('keeps messages in memory for tests and finds the latest per address', async () => {
    const mailbox = new DevMailbox({ log: () => {} });
    await mailbox.sendMagicLink(message);
    await mailbox.sendMagicLink({ ...message, url: `${message.url}2` });
    await mailbox.sendMagicLink({ ...message, to: 'other@example.org' });
    expect(mailbox.messages()).toHaveLength(3);
    expect(mailbox.latestFor('OUDER@example.org')?.url).toBe(`${message.url}2`);
    expect(mailbox.latestFor('nobody@example.org')).toBeUndefined();
    mailbox.clear();
    expect(mailbox.messages()).toEqual([]);
  });

  it('logs that a message was queued, without address, link or token', async () => {
    const lines: string[] = [];
    const mailbox = new DevMailbox({ log: (line) => lines.push(line) });
    await mailbox.sendMagicLink(message);
    expect(lines).toEqual(['accounts: magic link queued in the dev mailbox (message 1)']);
  });

  it('prints the link only when asked to (local development)', async () => {
    const lines: string[] = [];
    const mailbox = new DevMailbox({ log: (line) => lines.push(line), printLinks: true });
    await mailbox.sendMagicLink(message);
    expect(lines.join('\n')).toContain(message.url);
  });

  it('keeps the account deletion notice apart, logged without the address (S-33)', async () => {
    const lines: string[] = [];
    const mailbox = new DevMailbox({ log: (line) => lines.push(line), printLinks: true });
    await mailbox.sendAccountDeleted({ to: 'ouder@example.org', locale: 'nl-BE' });
    expect(mailbox.accountDeletedNotices()).toEqual([{ to: 'ouder@example.org', locale: 'nl-BE' }]);
    expect(mailbox.messages()).toEqual([]);
    expect(lines).toEqual(['accounts: account deletion notice queued in the dev mailbox']);
    mailbox.clear();
    expect(mailbox.accountDeletedNotices()).toEqual([]);
  });
});

describe('devMailboxPrintsLinks', () => {
  const optIn = { PICTO_DEV_MAILBOX_PRINT_LINKS: '1', PICTO_ENV: 'development' };

  it('needs the explicit opt-in in the development or test profile', () => {
    expect(devMailboxPrintsLinks(optIn)).toBe(true);
    expect(devMailboxPrintsLinks({ ...optIn, PICTO_ENV: 'test' })).toBe(true);
    expect(devMailboxPrintsLinks({ PICTO_ENV: 'development' })).toBe(false);
    expect(devMailboxPrintsLinks({ ...optIn, PICTO_ENV: 'staging' })).toBe(false);
    expect(devMailboxPrintsLinks({ ...optIn, PICTO_ENV: 'production' })).toBe(false);
    expect(devMailboxPrintsLinks({ PICTO_DEV_MAILBOX_PRINT_LINKS: '1' })).toBe(false);
  });

  it('never prints links in production mode, even with the opt-in', () => {
    expect(devMailboxPrintsLinks({ ...optIn, NODE_ENV: 'production' })).toBe(false);
    expect(devMailboxPrintsLinks({ ...optIn, PICTO_ENV: 'test', NODE_ENV: 'production' })).toBe(
      false,
    );
  });
});
