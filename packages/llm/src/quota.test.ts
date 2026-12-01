import { describe, expect, it } from 'vitest';
import { createInMemoryQuotaStore } from './quota.js';

const DAY = 86_400_000;

describe('in-memory quota store', () => {
  it('allows calls up to the limit, then denies until the window resets', async () => {
    let now = Date.UTC(2026, 9, 31, 10, 0, 0);
    const store = createInMemoryQuotaStore({
      limits: { llm: { max: 2, windowMs: DAY } },
      now: () => now,
    });

    await expect(store.consume('user-a', 'llm')).resolves.toMatchObject({
      allowed: true,
      remaining: 1,
    });
    await expect(store.consume('user-a', 'llm')).resolves.toMatchObject({
      allowed: true,
      remaining: 0,
    });
    const denied = await store.consume('user-a', 'llm');
    expect(denied).toEqual({
      allowed: false,
      remaining: 0,
      resetsAt: new Date(Date.UTC(2026, 10, 1, 0, 0, 0)),
    });

    now = Date.UTC(2026, 10, 1, 0, 0, 1);
    await expect(store.consume('user-a', 'llm')).resolves.toMatchObject({
      allowed: true,
      remaining: 1,
    });
  });

  it('counts each user and each kind separately', async () => {
    const store = createInMemoryQuotaStore({
      limits: { llm: { max: 1, windowMs: DAY }, stt: { max: 1, windowMs: DAY } },
    });
    expect((await store.consume('user-a', 'llm')).allowed).toBe(true);
    expect((await store.consume('user-a', 'llm')).allowed).toBe(false);
    expect((await store.consume('user-b', 'llm')).allowed).toBe(true);
    expect((await store.consume('user-a', 'stt')).allowed).toBe(true);
  });

  it('gives a unit back on refund, within the same window only', async () => {
    let now = Date.UTC(2026, 9, 31, 10, 0, 0);
    const store = createInMemoryQuotaStore({
      limits: { llm: { max: 1, windowMs: DAY } },
      now: () => now,
    });
    const first = await store.consume('user-a', 'llm');
    await store.refund('user-a', 'llm', first);
    expect((await store.consume('user-a', 'llm')).allowed).toBe(true);

    // A refund never takes the count below zero, and a late one for an old window is ignored.
    const second = await store.consume('user-b', 'llm');
    now = Date.UTC(2026, 10, 1, 0, 0, 1);
    await store.consume('user-b', 'llm');
    await store.refund('user-b', 'llm', second);
    expect((await store.consume('user-b', 'llm')).allowed).toBe(false);
  });

  it('refuses a kind without a configured limit instead of allowing unlimited calls', async () => {
    const store = createInMemoryQuotaStore({ limits: { llm: { max: 1, windowMs: DAY } } });
    await expect(store.consume('user-a', 'stt')).rejects.toThrow(/no quota limit/i);
  });
});
