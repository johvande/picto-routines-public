import dns from 'node:dns';
import net from 'node:net';
import { describe, expect, it } from 'vitest';

// ADR-0082 point 5: no test opens a network connection. The guard is installed only by the
// setup file in vitest.config.ts. This file must not import it, or the test would install
// the guard itself and stay green with the setup file removed.

const blocked = { name: 'NetworkBlockedError' };

describe('no-network guard', () => {
  it('is installed by the vitest setup file', () => {
    expect((globalThis as Record<symbol, unknown>)[Symbol.for('picto.noNetwork')]).toBe(true);
  });

  it('fails any fetch, including the dev model server', async () => {
    await expect(fetch('http://127.0.0.1:51434/v1/models')).rejects.toMatchObject(blocked);
    await expect(fetch('https://example.org/')).rejects.toMatchObject(blocked);
  });

  it('fails DNS lookups, so no test resolves a real host name', async () => {
    await expect(dns.promises.lookup('api.openai.com', { all: true })).rejects.toMatchObject(
      blocked,
    );
    expect(() => dns.lookup('api.openai.com', () => undefined)).toThrow(
      /Network access is blocked/,
    );
  });

  it('fails raw socket connects', () => {
    expect(() => net.connect(80, 'example.org')).toThrow(/Network access is blocked/);
    expect(() => new net.Socket().connect(51434, '127.0.0.1')).toThrow(/Network access is blocked/);
  });
});
