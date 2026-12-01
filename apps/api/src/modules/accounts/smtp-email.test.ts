import { createServer, type Server, type Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EmailDeliveryError,
  SmtpEmailSender,
  composeAccountDeleted,
  composeInactivityWarning,
  composeMagicLink,
  createSmtpTransport,
  type OutgoingMail,
} from './smtp-email.js';

const LINK = 'https://picto.example/login/finish#token=AbCdEfGhIjKlMnOpQrStUvWxYz012345';
const ADDRESS = 'ouder@example.org';

describe('message text', () => {
  it('writes the login link mail in Dutch, with the link and how long it works', () => {
    const mail = composeMagicLink({ to: ADDRESS, url: LINK, locale: 'nl-BE' });
    expect(mail.subject).toBe('Je inloglink voor picto-routines');
    expect(mail.text).toContain(LINK);
    expect(mail.text).toContain('15 minuten');
    expect(mail.text.trimEnd().endsWith('picto-routines')).toBe(true);
  });

  it('follows the account language', () => {
    expect(composeMagicLink({ to: ADDRESS, url: LINK, locale: 'en' }).subject).toBe(
      'Your picto-routines login link',
    );
    expect(composeAccountDeleted({ to: ADDRESS, locale: 'nl-BE' }).subject).toContain('verwijderd');
  });

  it('makes no therapy or medical claims and carries no tracking or HTML', () => {
    for (const locale of ['nl-BE', 'en']) {
      const texts = [
        composeMagicLink({ to: ADDRESS, url: LINK, locale }).text,
        composeAccountDeleted({ to: ADDRESS, locale }).text,
      ].join('\n');
      expect(texts).not.toMatch(/therap|behandel|treat|diagnos|medisch|medical|autis/i);
      expect(texts).not.toMatch(/<[a-z]/i);
      expect(texts.match(/https?:\/\/\S+/g) ?? []).toEqual([LINK]);
    }
  });
});

describe('inactivity warning text (SEC-6)', () => {
  it('names the deletion date in Belgian time and links to the login page', () => {
    const mail = composeInactivityWarning({
      to: ADDRESS,
      locale: 'nl-BE',
      loginUrl: 'https://picto.example/login',
      deleteOn: new Date('2027-12-31T23:30:00Z'),
    });
    expect(mail.subject).toBe('Je account bij picto-routines wordt binnenkort gewist');
    // 23:30 UTC is already 1 January in Brussels.
    expect(mail.text).toContain('1 januari 2028');
    expect(mail.text).toContain('https://picto.example/login');
    expect(mail.text).not.toMatch(/therap|behandel|diagnos|medisch|autis/i);
  });
});

describe('SmtpEmailSender', () => {
  it('sends from the configured address and logs neither address nor link', async () => {
    const sent: OutgoingMail[] = [];
    const lines: string[] = [];
    const sender = new SmtpEmailSender({
      transport: { sendMail: (mail) => Promise.resolve(sent.push(mail)) },
      from: 'picto-routines <noreply@picto.example>',
      log: (line) => lines.push(line),
    });
    await sender.sendMagicLink({ to: ADDRESS, url: LINK, locale: 'nl-BE' });
    await sender.sendAccountDeleted({ to: ADDRESS, locale: 'nl-BE' });
    expect(sent.map((m) => [m.from, m.to])).toEqual([
      ['picto-routines <noreply@picto.example>', ADDRESS],
      ['picto-routines <noreply@picto.example>', ADDRESS],
    ]);
    expect(lines).toEqual([
      'accounts: magic link email sent',
      'accounts: account deletion notice email sent',
    ]);
  });

  it('hides the provider error text, which can quote the address', async () => {
    const lines: string[] = [];
    const failure = Object.assign(new Error(`550 mailbox ${ADDRESS} unknown`), {
      name: 'SmtpError',
    });
    const sender = new SmtpEmailSender({
      transport: { sendMail: () => Promise.reject(failure) },
      from: 'noreply@picto.example',
      log: (line) => lines.push(line),
    });
    const error = await sender
      .sendMagicLink({ to: ADDRESS, url: LINK, locale: 'nl-BE' })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailDeliveryError);
    expect(String((error as Error).message)).not.toContain(ADDRESS);
    expect(lines).toEqual(['accounts: magic link email failed (SmtpError)']);
  });
});

describe('createSmtpTransport', () => {
  it('refuses plain SMTP to another machine', () => {
    expect(() =>
      createSmtpTransport({
        host: 'smtp.example.org',
        port: 25,
        security: 'none',
        auth: undefined,
        from: 'noreply@picto.example',
      }),
    ).toThrow(/only allowed to a server on this machine/);
  });

  // A small SMTP server on loopback: enough of RFC 5321 for one message.
  let server: Server;
  let port = 0;
  const received: { from: string; to: string[]; data: string }[] = [];
  beforeAll(async () => {
    server = createServer((socket: Socket) => {
      let mail = { from: '', to: [] as string[], data: '' };
      let inData = false;
      let buffer = '';
      socket.write('220 test ESMTP\r\n');
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        let at: number;
        while ((at = buffer.indexOf('\r\n')) >= 0) {
          const line = buffer.slice(0, at);
          buffer = buffer.slice(at + 2);
          if (inData) {
            if (line === '.') {
              inData = false;
              received.push(mail);
              mail = { from: '', to: [], data: '' };
              socket.write('250 queued\r\n');
            } else mail.data += `${line.startsWith('..') ? line.slice(1) : line}\n`;
          } else if (/^(EHLO|HELO)/i.test(line)) socket.write('250 test\r\n');
          else if (/^MAIL FROM:/i.test(line)) {
            mail.from = line.slice(10).trim();
            socket.write('250 ok\r\n');
          } else if (/^RCPT TO:/i.test(line)) {
            mail.to.push(line.slice(8).trim());
            socket.write('250 ok\r\n');
          } else if (/^DATA/i.test(line)) {
            inData = true;
            socket.write('354 go\r\n');
          } else if (/^QUIT/i.test(line)) {
            socket.end('221 bye\r\n');
          } else socket.write('250 ok\r\n');
        }
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    port = typeof address === 'object' && address ? address.port : 0;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('delivers a login mail to a real SMTP server, plain text in UTF-8', async () => {
    const sender = new SmtpEmailSender({
      transport: createSmtpTransport({
        host: '127.0.0.1',
        port,
        security: 'none',
        auth: undefined,
        from: 'picto-routines <noreply@picto.example>',
      }),
      from: 'picto-routines <noreply@picto.example>',
      log: () => {},
    });
    await sender.sendMagicLink({ to: ADDRESS, url: LINK, locale: 'nl-BE' });
    expect(received).toHaveLength(1);
    const [mail] = received;
    expect(mail?.from).toBe('<noreply@picto.example>');
    expect(mail?.to).toEqual([`<${ADDRESS}>`]);
    expect(mail?.data).toMatch(/^Content-Type: text\/plain; charset=utf-8$/im);
    expect(mail?.data).toMatch(/^Subject: Je inloglink voor picto-routines$/m);
    // Quoted-printable may wrap the long link; join soft line breaks before looking for it.
    expect(mail?.data.replace(/=\n/g, '').replace(/=3D/g, '=')).toContain(LINK);
  });
});
