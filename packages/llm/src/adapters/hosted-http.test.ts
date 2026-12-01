import net from 'node:net';
import { describe, expect, it } from 'vitest';
import { LlmProviderError } from '../errors.js';
import { fixedResolver, recordedFetch } from '../testing/recorded-fetch.js';
import { PROVIDER_IDS } from '../types.js';
import type { HostResolver } from './address.js';
import {
  ADAPTER_REGIONS,
  MAX_RESPONSE_BYTES,
  effectiveRegion,
  postJson,
  readApiKey,
} from './hosted-http.js';

const KEY = 'test-key-not-real';

async function providerError(promise: Promise<unknown>): Promise<LlmProviderError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LlmProviderError);
  return error as LlmProviderError;
}

/** Everything an error could leak through: message, string form, JSON and the cause chain. */
function leakText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current !== undefined && depth < 5; depth++) {
    parts.push(String(current));
    if (current instanceof Error) {
      parts.push(current.message, current.stack ?? '', JSON.stringify(current));
      current = current.cause;
    } else {
      parts.push(JSON.stringify(current));
      current = undefined;
    }
  }
  return parts.join('\n');
}

const post = (
  fetchImpl: typeof fetch | undefined,
  extra: { timeoutMs?: number; signal?: AbortSignal; resolve?: HostResolver } = {},
) =>
  postJson({
    provider: 'openai',
    url: 'https://api.example.test/v1/chat/completions',
    headers: { authorization: `Bearer ${KEY}` },
    body: { model: 'm', messages: [{ role: 'user', content: 'opstaan, plassen' }] },
    timeoutMs: extra.timeoutMs ?? 1000,
    ...(extra.signal && { signal: extra.signal }),
    ...(fetchImpl && { fetch: fetchImpl }),
    resolve: extra.resolve ?? fixedResolver('203.0.113.10'),
  });

const hanging = ((_input: unknown, init?: RequestInit) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
  })) as typeof fetch;

describe('hosted HTTP helper', () => {
  it('posts JSON and returns the parsed body', async () => {
    const rec = recordedFetch({ body: { ok: 1 } });
    await expect(post(rec.fetch)).resolves.toEqual({ ok: 1 });
    expect(rec.calls[0]).toMatchObject({
      url: 'https://api.example.test/v1/chat/completions',
      method: 'POST',
    });
  });

  it('refuses to follow redirects, so the key never goes to another host', async () => {
    let seen: RequestInit | undefined;
    const spy = (async (_input: unknown, init?: RequestInit) => {
      seen = init;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    await post(spy);
    expect(seen?.redirect).toBe('error');
    expect(new Headers(seen?.headers).get('content-type')).toBe('application/json');
  });

  it.each([429, 500, 503, 401])(
    'turns HTTP %i into http-error with the status, never the body or key',
    async (status) => {
      const rec = recordedFetch({ status, body: `ECHO opstaan ${KEY}` });
      const error = await providerError(post(rec.fetch));
      expect(error).toMatchObject({ code: 'http-error', status, provider: 'openai' });
      expect(leakText(error)).not.toContain('opstaan');
      expect(leakText(error)).not.toContain(KEY);
    },
  );

  it('turns an unreadable body into bad-response', async () => {
    const error = await providerError(post(recordedFetch({ body: '{"id": "trunc' }).fetch));
    expect(error.code).toBe('bad-response');
    expect(leakText(error)).not.toContain('trunc');
  });

  it('turns its own time limit into timeout', async () => {
    const error = await providerError(post(hanging, { timeoutMs: 5 }));
    expect(error.code).toBe('timeout');
    expect(leakText(error)).not.toContain(KEY);
  });

  it('turns a caller abort after sending into unavailable', async () => {
    const controller = new AbortController();
    const sent = (async (input: string, init?: RequestInit) => {
      controller.abort();
      return hanging(input, init);
    }) as typeof fetch;
    const pending = post(sent, { signal: controller.signal });
    expect((await providerError(pending)).code).toBe('unavailable');
  });

  it('turns a caller abort before sending into refused: nothing left', async () => {
    const controller = new AbortController();
    const rec = recordedFetch({ body: {} });
    const pending = post(rec.fetch, { signal: controller.signal });
    controller.abort();
    expect((await providerError(pending)).code).toBe('refused');
    expect(rec.calls).toHaveLength(0);
  });

  it('turns a connection failure into unavailable without the key', async () => {
    const failing = (async (_input: unknown, init?: RequestInit) => {
      throw new TypeError(`fetch failed ${JSON.stringify(init?.headers)}`);
    }) as typeof fetch;
    const error = await providerError(post(failing));
    expect(error.code).toBe('unavailable');
    expect(error.cause).toBeUndefined();
    expect(leakText(error)).not.toContain(KEY);
  });

  it('without a resolver uses the system resolver, which the test guard blocks: nothing is sent', async () => {
    const rec = recordedFetch({ body: {} });
    const error = await providerError(
      postJson({
        provider: 'mistral',
        url: 'https://api.example.test/v1',
        headers: {},
        body: {},
        timeoutMs: 1000,
        fetch: rec.fetch,
      }),
    );
    expect(error.code).toBe('refused');
    expect(rec.calls).toHaveLength(0);
  });
});

describe('hosted HTTP helper: address check at call time (S-13 review)', () => {
  it.each(['127.0.0.1', '10.0.0.1', '169.254.169.254', '::1', '::ffff:10.0.0.1', '0.0.0.0'])(
    'refuses without sending when the host resolves to %s',
    async (address) => {
      const rec = recordedFetch({ body: {} });
      const error = await providerError(post(rec.fetch, { resolve: fixedResolver(address) }));
      expect(error.code).toBe('refused');
      expect(rec.calls).toHaveLength(0);
    },
  );

  it('refuses when any one of several addresses is not public', async () => {
    const rec = recordedFetch({ body: {} });
    const resolve = fixedResolver('203.0.113.10', '192.168.1.5');
    expect((await providerError(post(rec.fetch, { resolve }))).code).toBe('refused');
    expect(rec.calls).toHaveLength(0);
  });

  it('fails closed without sending when the resolver fails or finds nothing', async () => {
    for (const resolve of [
      (async () => {
        throw new Error('ENOTFOUND api.example.test');
      }) as HostResolver,
      (async () => []) as HostResolver,
      (() => {
        throw new Error('sync failure');
      }) as unknown as HostResolver,
    ]) {
      const rec = recordedFetch({ body: {} });
      const error = await providerError(post(rec.fetch, { resolve }));
      expect(error.code).toBe('refused');
      expect(error.cause).toBeUndefined();
      expect(rec.calls).toHaveLength(0);
    }
  });

  it('checks a literal IP host without resolving it', async () => {
    const rec = recordedFetch({ body: {} });
    let resolved = 0;
    const error = await providerError(
      postJson({
        provider: 'openai',
        url: 'https://10.0.0.7/v1/chat/completions',
        headers: {},
        body: {},
        timeoutMs: 1000,
        fetch: rec.fetch,
        resolve: async () => {
          resolved++;
          return [];
        },
      }),
    );
    expect(error.code).toBe('refused');
    expect(resolved).toBe(0);
    expect(rec.calls).toHaveLength(0);
  });

  it('connects the default transport to the checked address, with the configured name for TLS', async () => {
    const original = net.Socket.prototype.connect;
    const seen: unknown[] = [];
    net.Socket.prototype.connect = function spy(...args: unknown[]): never {
      const target = args[0] as { host?: unknown; servername?: unknown };
      seen.push({ host: target.host, servername: target.servername });
      throw new Error('blocked by test spy');
    } as typeof original;
    try {
      const error = await providerError(post(undefined));
      expect(error.code).toBe('unavailable');
    } finally {
      net.Socket.prototype.connect = original;
    }
    expect(seen.length).toBeGreaterThan(0);
    const target = JSON.stringify(seen);
    expect(target).toContain('203.0.113.10');
    expect(target).toContain('"servername":"api.example.test"');
    expect(target).not.toContain('"host":"api.example.test"');
  });
});

describe('hosted HTTP helper: limits (S-13 review)', () => {
  it('turns a body over 1 MiB into bad-response', async () => {
    const big = JSON.stringify({ pad: 'x'.repeat(MAX_RESPONSE_BYTES) });
    const error = await providerError(post(recordedFetch({ body: big }).fetch));
    expect(error.code).toBe('bad-response');
  });

  it('turns a declared content length over 1 MiB into bad-response without reading', async () => {
    let pulled = 0;
    const declared = (async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            pulled++;
            controller.enqueue(new TextEncoder().encode('{}'));
            controller.close();
          },
        }),
        { status: 200, headers: { 'content-length': String(MAX_RESPONSE_BYTES + 1) } },
      )) as typeof fetch;
    expect((await providerError(post(declared))).code).toBe('bad-response');
    expect(pulled).toBeLessThanOrEqual(1);
  });

  it('accepts a body just under the limit', async () => {
    const body = JSON.stringify({ pad: 'x'.repeat(MAX_RESPONSE_BYTES - 20) });
    await expect(post(recordedFetch({ body }).fetch)).resolves.toMatchObject({});
  });

  it.each([2 ** 40, -1, Number.NaN])(
    'turns a time limit the timers refuse (%s) into refused, sending nothing',
    async (timeoutMs) => {
      const rec = recordedFetch({ body: {} });
      const error = await providerError(post(rec.fetch, { timeoutMs }));
      expect(error.code).toBe('refused');
      expect(rec.calls).toHaveLength(0);
    },
  );
});

describe('API key from the environment', () => {
  it('reads the key from the named variable', () => {
    expect(readApiKey('openai', 'PICTO_OPENAI_API_KEY', { PICTO_OPENAI_API_KEY: KEY })).toBe(KEY);
  });

  it('refuses, naming only the variable, when the key is missing or blank', () => {
    for (const env of [{}, { PICTO_OPENAI_API_KEY: '  ' }]) {
      let error: unknown;
      try {
        readApiKey('openai', 'PICTO_OPENAI_API_KEY', env);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(LlmProviderError);
      expect(error).toMatchObject({ code: 'refused', provider: 'openai' });
    }
  });
});

describe('adapter regions (one source of truth, S21-9)', () => {
  it('declares a region for every provider: self-hosted EU, every hosted one non-EU', () => {
    expect(Object.keys(ADAPTER_REGIONS).sort()).toEqual([...PROVIDER_IDS].sort());
    expect(ADAPTER_REGIONS['self-hosted']).toBe('eu');
    for (const id of PROVIDER_IDS.filter((p) => p !== 'self-hosted')) {
      expect(ADAPTER_REGIONS[id]).toBe('non-eu');
    }
  });

  it('lets the stricter of config and adapter win', () => {
    expect(effectiveRegion('eu', 'eu')).toBe('eu');
    expect(effectiveRegion('eu', 'non-eu')).toBe('non-eu');
    expect(effectiveRegion('non-eu', 'eu')).toBe('non-eu');
    expect(effectiveRegion('non-eu', 'non-eu')).toBe('non-eu');
  });
});
