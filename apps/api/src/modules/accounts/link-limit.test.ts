import { describe, expect, it } from 'vitest';
import { DevMailbox } from './email.js';
import { MAGIC_LINKS_PER_ADDRESS, limitMagicLinksPerAddress } from './link-limit.js';

const link = (to: string) => ({
  to,
  url: 'https://picto.example/login/finish#token=x',
  locale: 'nl-BE',
});

describe('login links per address (S19-3)', () => {
  it('sends 3 links per address per 15 minutes, then drops more without an error', async () => {
    let t = 0;
    const lines: string[] = [];
    const mailbox = new DevMailbox({ log: () => {} });
    const sender = limitMagicLinksPerAddress(mailbox, { now: () => t, log: (l) => lines.push(l) });
    for (let i = 0; i < 5; i++) await sender.sendMagicLink(link('Ouder@Example.org'));
    expect(mailbox.messages()).toHaveLength(MAGIC_LINKS_PER_ADDRESS.max);
    expect(lines).toEqual([
      'accounts: login link not sent (address limit)',
      'accounts: login link not sent (address limit)',
    ]);
    // Case and spacing do not make a new address.
    await sender.sendMagicLink(link(' ouder@example.org'));
    expect(mailbox.messages()).toHaveLength(3);
    // Another address has its own count.
    await sender.sendMagicLink(link('ander@example.org'));
    expect(mailbox.messages()).toHaveLength(4);
    // The window slides: after 15 minutes from the first link, one more goes.
    t = MAGIC_LINKS_PER_ADDRESS.windowMs + 1;
    await sender.sendMagicLink(link('ouder@example.org'));
    expect(mailbox.messages()).toHaveLength(5);
  });

  it('does not count a failed send against the address', async () => {
    let fail = true;
    const mailbox = new DevMailbox({ log: () => {} });
    const flaky = {
      ...mailbox,
      sendAccountDeleted: mailbox.sendAccountDeleted.bind(mailbox),
      sendInactivityWarning: mailbox.sendInactivityWarning.bind(mailbox),
      sendMagicLink: (message: ReturnType<typeof link>) =>
        fail ? Promise.reject(new Error('smtp down')) : mailbox.sendMagicLink(message),
    };
    const sender = limitMagicLinksPerAddress(flaky, { now: () => 0, log: () => {} });
    for (let i = 0; i < 5; i++) {
      await expect(sender.sendMagicLink(link('ouder@example.org'))).rejects.toThrow('smtp down');
    }
    fail = false;
    for (let i = 0; i < 5; i++) await sender.sendMagicLink(link('ouder@example.org'));
    expect(mailbox.messages()).toHaveLength(MAGIC_LINKS_PER_ADDRESS.max);
  });

  it('passes the account deletion notice through unlimited', async () => {
    const mailbox = new DevMailbox({ log: () => {} });
    const sender = limitMagicLinksPerAddress(mailbox, { log: () => {}, max: 1 });
    await sender.sendAccountDeleted({ to: 'a@example.org', locale: 'nl-BE' });
    await sender.sendAccountDeleted({ to: 'a@example.org', locale: 'nl-BE' });
    expect(mailbox.accountDeletedNotices()).toHaveLength(2);
  });

  it('logs no address', async () => {
    const lines: string[] = [];
    const sender = limitMagicLinksPerAddress(new DevMailbox({ log: () => {} }), {
      log: (l) => lines.push(l),
      max: 0,
    });
    await sender.sendMagicLink(link('ouder@example.org'));
    expect(lines.join('\n')).not.toContain('example.org');
  });
});
