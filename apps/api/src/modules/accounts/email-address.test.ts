import { describe, expect, it } from 'vitest';
import { hasNonAsciiLocalPart, normaliseEmailAddress } from './email-address.js';

describe('hasNonAsciiLocalPart (S19-5)', () => {
  it.each(['zoë@example.be', 'ζωή@example.gr', 'Zoë@example.be', 'zoë@bücher.de'])(
    'is true for %s',
    (email) => {
      expect(hasNonAsciiLocalPart(normaliseEmailAddress(email))).toBe(true);
    },
  );

  it.each(['user@bücher.de', 'user@xn--bcher-kva.de', 'ouder@example.org', 'no-at-sign'])(
    'is false for %s (ASCII local part, IDN domain allowed)',
    (email) => {
      expect(hasNonAsciiLocalPart(normaliseEmailAddress(email))).toBe(false);
    },
  );
});

describe('normaliseEmailAddress', () => {
  it.each([
    ['user@bücher.de', 'user@xn--bcher-kva.de'],
    ['user@xn--bcher-kva.de', 'user@xn--bcher-kva.de'],
    ['user@bücher.de', 'user@xn--bcher-kva.de'],
    ['  ouder@example.org ', 'ouder@example.org'],
    ['ouder@Example.ORG', 'ouder@example.org'],
    ['ζωή@παράδειγμα.gr', 'ζωή@xn--hxajbheg2az3al.gr'],
  ])('%s becomes %s', (input, expected) => {
    expect(normaliseEmailAddress(input)).toBe(expected);
  });

  it('leaves the local part as typed (NFC only)', () => {
    expect(normaliseEmailAddress('Zoë@example.be')).toBe('Zoë@example.be');
  });

  it.each(['not an email', '@example.org', 'user@', 'user@exa mple.org'])(
    'leaves %s for the validator to refuse',
    (input) => {
      expect(normaliseEmailAddress(input)).toBe(input);
    },
  );
});
