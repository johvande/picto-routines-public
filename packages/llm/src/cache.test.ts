import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CACHE_MAX_AGE_MS,
  cacheKey,
  createInMemoryParseCache,
  type CacheKeyParts,
  type CachedEntry,
} from './cache.js';

// LLM-07 and harness spec section 6: SHA-256 key over NFC input, locale, prompt ID with
// version, model ID and provider; deleting an account deletes its cache entries.

const parts: CacheKeyParts = {
  accountId: 'acct-1',
  input: 'Ochtend voor Lukas: opstaan, plassen',
  locale: 'nl-BE',
  promptRef: 'parse-steps@1.0.0',
  provider: 'self-hosted',
  model: 'dev-model:7b',
  seed: 42,
  maxTokens: 2048,
  contextDigest: 'vocab-digest-1',
};

const entry = (value: unknown = { steps: [] }): CachedEntry => ({
  value,
  provider: 'self-hosted',
  modelId: 'dev-model:7b',
  leftEu: false,
});

describe('cacheKey', () => {
  it('is a SHA-256 hex digest that never holds the input in clear', () => {
    const key = cacheKey(parts);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).toBe(cacheKey({ ...parts }));
  });

  it.each([
    ['input', { input: 'Ochtend voor Lukas: opstaan' }],
    ['locale', { locale: 'fr-BE' }],
    ['prompt version', { promptRef: 'parse-steps@1.0.1' }],
    ['prompt ID', { promptRef: 'localise-labels@1.0.0' }],
    ['model', { model: 'dev-model:8b' }],
    ['provider', { provider: 'mistral' as const }],
    ['account', { accountId: 'acct-2' }],
    ['seed', { seed: 7 }],
    ['output budget', { maxTokens: 4096 }],
    ['context (vocabulary)', { contextDigest: 'vocab-digest-2' }],
    ['thinking setting', { thinking: false }],
  ])('changes when the %s changes', (_name, change) => {
    expect(cacheKey({ ...parts, ...change })).not.toBe(cacheKey(parts));
  });

  it('gives the same key for the same text in NFC and NFD', () => {
    const nfc = 'café om 8 uur'.normalize('NFC');
    const nfd = nfc.normalize('NFD');
    expect(nfd).not.toBe(nfc);
    expect(cacheKey({ ...parts, input: nfd })).toBe(cacheKey({ ...parts, input: nfc }));
  });
});

describe('in-memory parse cache', () => {
  it('misses, then hits after a set', () => {
    const cache = createInMemoryParseCache();
    const key = cacheKey(parts);
    expect(cache.get(key)).toBeUndefined();
    cache.set('acct-1', key, entry({ steps: ['a'] }), cache.epoch('acct-1'));
    expect(cache.get(key)).toEqual(entry({ steps: ['a'] }));
  });

  it('never stores an entry that left the EU (PRV-04)', () => {
    const cache = createInMemoryParseCache();
    const key = cacheKey(parts);
    cache.set(
      'acct-1',
      key,
      { ...entry(), provider: 'mistral', leftEu: true },
      cache.epoch('acct-1'),
    );
    expect(cache.get(key)).toBeUndefined();
    expect(cache.size()).toBe(0);
  });

  it('returns a copy, so a caller cannot change a cached value', () => {
    const cache = createInMemoryParseCache();
    const key = cacheKey(parts);
    cache.set('acct-1', key, entry({ steps: ['a'] }), cache.epoch('acct-1'));
    (cache.get(key)?.value as { steps: string[] }).steps.push('changed');
    expect(cache.get(key)?.value).toEqual({ steps: ['a'] });
  });

  it('deletes every entry of a purged account and keeps other accounts', () => {
    const cache = createInMemoryParseCache();
    const a1 = cacheKey(parts);
    const a2 = cacheKey({ ...parts, locale: 'fr-BE' });
    const b1 = cacheKey({ ...parts, accountId: 'acct-2' });
    cache.set('acct-1', a1, entry(), cache.epoch('acct-1'));
    cache.set('acct-1', a2, entry(), cache.epoch('acct-1'));
    cache.set('acct-2', b1, entry(), cache.epoch('acct-2'));
    cache.purgeAccount('acct-1');
    expect(cache.get(a1)).toBeUndefined();
    expect(cache.get(a2)).toBeUndefined();
    expect(cache.get(b1)).toBeDefined();
    expect(cache.size()).toBe(1);
  });

  it('never stores content from a call that started before the account was purged', () => {
    const cache = createInMemoryParseCache();
    const key = cacheKey(parts);
    const startedAt = cache.epoch('acct-1');
    cache.purgeAccount('acct-1');
    cache.set('acct-1', key, entry(), startedAt);
    expect(cache.get(key)).toBeUndefined();
    expect(cache.size()).toBe(0);
    // A call that starts after the purge may cache again.
    cache.set('acct-1', key, entry(), cache.epoch('acct-1'));
    expect(cache.get(key)).toBeDefined();
  });

  it('expires an entry after maxAgeMs and forgets it', () => {
    let clock = 1_000;
    const cache = createInMemoryParseCache({ maxAgeMs: 500, now: () => clock });
    const key = cacheKey(parts);
    cache.set('acct-1', key, entry(), cache.epoch('acct-1'));
    clock += 499;
    expect(cache.get(key)).toBeDefined();
    clock += 2;
    expect(cache.get(key)).toBeUndefined();
    expect(cache.size()).toBe(0);
  });

  it('expires entries after 6 hours by default', () => {
    let clock = 0;
    const cache = createInMemoryParseCache({ now: () => clock });
    const key = cacheKey(parts);
    cache.set('acct-1', key, entry(), cache.epoch('acct-1'));
    clock = DEFAULT_CACHE_MAX_AGE_MS + 1;
    expect(DEFAULT_CACHE_MAX_AGE_MS).toBe(6 * 60 * 60 * 1000);
    expect(cache.get(key)).toBeUndefined();
  });

  it('evicts the oldest entry when full', () => {
    const cache = createInMemoryParseCache({ maxEntries: 2 });
    const k = (input: string) => cacheKey({ ...parts, input });
    for (const input of ['a', 'b', 'c'])
      cache.set('acct-1', k(input), entry(), cache.epoch('acct-1'));
    expect(cache.get(k('a'))).toBeUndefined();
    expect(cache.get(k('b'))).toBeDefined();
    expect(cache.get(k('c'))).toBeDefined();
    cache.purgeAccount('acct-1');
    expect(cache.size()).toBe(0);
  });
});
