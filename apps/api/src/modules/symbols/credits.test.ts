import { describe, expect, it } from 'vitest';
import { buildApp } from '../../app.js';
import type { CreditEntry, CreditsSource } from './index.js';

const entries: CreditEntry[] = [
  {
    setId: 'credit-set',
    setVersion: '2.1.0',
    name: 'Credit test set',
    licence: 'CC-BY-4.0',
    attribution: 'Pictograms by the test author',
    sourceUrl: 'https://example.org/set',
  },
  {
    setId: 'other-set',
    setVersion: '1',
    name: 'Other set',
    licence: 'CC0-1.0',
    attribution: 'Other credit',
  },
];

const source = (list: () => Promise<CreditEntry[]>): CreditsSource => ({ listCredits: list });

describe('GET /v1/credits', () => {
  it('lists every enabled set with licence and attribution', async () => {
    const app = buildApp({ credits: source(() => Promise.resolve(entries)) });
    const res = await app.inject({ method: 'GET', url: '/v1/credits' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ sets: entries });
    await app.close();
  });

  it('returns 503 when no symbol database is configured', async () => {
    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/v1/credits' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'credits-unavailable' });
    await app.close();
  });

  it('returns 503 with a fixed code and no error detail when the source fails', async () => {
    const failing = source(() => Promise.reject(new Error('connect ECONNREFUSED secret-host')));
    const app = buildApp({ credits: failing });
    const res = await app.inject({ method: 'GET', url: '/v1/credits' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ error: 'credits-unavailable' });
    expect(res.body).not.toContain('secret-host');
    await app.close();
  });
});
