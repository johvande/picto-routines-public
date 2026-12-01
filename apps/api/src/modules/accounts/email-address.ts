// Email addresses at the accounts boundary (S19-5). Better Auth validates with zod
// `z.email()`, which accepts only ASCII. The domain part is converted to punycode first, so
// IDN domains work and `user@bücher.de` and `user@xn--bcher-kva.de` are one account.
// The local part is left as typed. Non-ASCII local parts are not allowed (S19-5, decided by
// Johan on 31 Oct 2026): the link request answers 400 `email-local-part-not-ascii`.
import { domainToASCII } from 'node:url';

/** True when the part before the last `@` has a character outside ASCII (`zoë@example.be`). */
export function hasNonAsciiLocalPart(email: string): boolean {
  const at = email.lastIndexOf('@');
  return at > 0 && [...email.slice(0, at)].some((ch) => (ch.codePointAt(0) ?? 0) > 0x7f);
}

/** NFC, trimmed, domain in its ASCII (punycode) form. Invalid domains are left unchanged. */
export function normaliseEmailAddress(raw: string): string {
  const email = raw.normalize('NFC').trim();
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return email;
  const domain = domainToASCII(email.slice(at + 1));
  return domain ? `${email.slice(0, at)}@${domain}` : email;
}
