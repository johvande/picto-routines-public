import net from 'node:net';
import { describe, expect, it } from 'vitest';
import {
  allowTestServer,
  connectAllowed,
  recordedConnects,
  testServerAllowed,
} from './testing/network-allow.js';

// No test in this package may reach a model or embedding server. The guard is installed by
// the setup file in vitest.config.ts; this file imports only its pure helper, so the guard
// tests below fail when the setup file is removed.

const blocked = { name: 'NetworkBlockedError' };

describe('no-network guard', () => {
  it('is installed by the vitest setup file', () => {
    expect((globalThis as Record<symbol, unknown>)[Symbol.for('picto.noNetwork')]).toBe(true);
  });

  it('fails any fetch, including the dev embeddings server', async () => {
    await expect(fetch('http://127.0.0.1:51435/v1/embeddings')).rejects.toMatchObject(blocked);
    await expect(fetch('https://example.org/')).rejects.toMatchObject(blocked);
  });

  it('fails raw socket connects to the embeddings server and the internet', () => {
    expect(() => new net.Socket().connect(51435, '127.0.0.1')).toThrow(/blocked/);
    expect(() => net.connect(80, 'example.org')).toThrow(/blocked/);
    expect(() => net.connect({ port: 443, host: 'example.org' })).toThrow(/blocked/);
  });

  it('lets through only the host and port of PICTO_DATABASE_URL', () => {
    const db = 'postgres://u:p@127.0.0.1:55432/picto';
    expect(connectAllowed([55432, '127.0.0.1'], db)).toBe(true);
    expect(connectAllowed([{ port: 55432, host: '127.0.0.1' }], db)).toBe(true);
    expect(connectAllowed(['55432', '127.0.0.1'], db)).toBe(true);
    expect(connectAllowed([51435, '127.0.0.1'], db)).toBe(false);
    expect(connectAllowed([55432, 'example.org'], db)).toBe(false);
    expect(connectAllowed([{ path: '/tmp/x.sock' }], db)).toBe(false);
    expect(connectAllowed([55432, '127.0.0.1'], undefined)).toBe(false);
    expect(connectAllowed([5432, 'localhost'], 'postgres://u@localhost/picto')).toBe(true);
  });

  it('lets a test reach its own server on 127.0.0.1 only, and records every connect', () => {
    const release = allowTestServer(40001);
    try {
      expect(testServerAllowed([{ port: 40001, host: '127.0.0.1' }])).toBe(true);
      // http.request passes normalised args as one array.
      expect(testServerAllowed([[{ port: '40001', host: '127.0.0.1', path: null }, null]])).toBe(
        true,
      );
      expect(testServerAllowed([[{ path: '/tmp/x.sock' }, null]])).toBe(false);
      expect(testServerAllowed([[{ port: 40001, host: '10.0.0.1' }, null]])).toBe(false);
      expect(testServerAllowed([40001, 'localhost'])).toBe(false);
      expect(testServerAllowed([40001, '10.0.0.1'])).toBe(false);
      expect(testServerAllowed([51435, '127.0.0.1'])).toBe(false);
      expect(() => new net.Socket().connect(51435, '127.0.0.1')).toThrow(/blocked/);
      expect(recordedConnects()).toContainEqual({ host: '127.0.0.1', port: 51435 });
    } finally {
      release();
    }
    expect(testServerAllowed([{ port: 40001, host: '127.0.0.1' }])).toBe(false);
  });
});
