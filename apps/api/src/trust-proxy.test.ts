import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

describe('PICTO_TRUST_PROXY', () => {
  it('uses the proxy address unless trust is on', async () => {
    const app = buildApp();
    app.get('/whoami', (request) => ({ ip: request.ip }));
    const res = await app.inject({
      method: 'GET',
      url: '/whoami',
      remoteAddress: '10.0.0.8',
      headers: { 'x-forwarded-for': '203.0.113.5' },
    });
    expect(res.json()).toEqual({ ip: '10.0.0.8' });
    await app.close();
  });

  it('reads the client address from X-Forwarded-For when trust is on', async () => {
    const app = buildApp({ trustProxy: true });
    app.get('/whoami', (request) => ({ ip: request.ip }));
    const res = await app.inject({
      method: 'GET',
      url: '/whoami',
      remoteAddress: '10.0.0.8',
      headers: { 'x-forwarded-for': '203.0.113.5' },
    });
    expect(res.json()).toEqual({ ip: '203.0.113.5' });
    await app.close();
  });
});
