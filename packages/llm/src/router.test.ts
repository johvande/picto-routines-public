import { describe, expect, it, vi } from 'vitest';
import type { ProviderGateClearance, ProvidersConfig } from './config.js';
import {
  LlmAbortedError,
  LlmConfigError,
  LlmNoEligibleProviderError,
  LlmProviderError,
  LlmQuotaExceededError,
  LlmUnavailableError,
} from './errors.js';
import type { LlmLogRecord } from './logging.js';
import { createInMemoryQuotaStore, type QuotaStore } from './quota.js';
import {
  NON_EU_OPT_IN_READ_TIMEOUT_MS,
  createLlmRouter,
  routeTargets,
  type NonEuOptInReader,
  type RouteContext,
} from './router.js';
import { createFakeProvider, type FakeLlmProvider } from './testing/fake-provider.js';
import type { ProviderId, Region } from './types.js';

const DAY = 86_400_000;
const messages = [{ role: 'user' as const, content: 'opstaan, plassen' }];
const euUser: RouteContext = { userId: 'user-1', locale: 'nl-BE' };

/** A reader with a fixed answer for every account. */
const fixedOptIn = (allowed: boolean): NonEuOptInReader => ({
  nonEuAllowed: () => Promise.resolve(allowed),
});
const notOptedIn = fixedOptIn(false);
const optedIn = fixedOptIn(true);

type Entry = { id: ProviderId; enabled?: boolean; region: Region; models?: Record<string, string> };

function config(selfHosted: Omit<Entry, 'id'>, fallbacks: Entry[] = []): ProvidersConfig {
  const entry = (e: Entry) => ({
    id: e.id,
    enabled: e.enabled ?? true,
    region: e.region,
    models: e.models ?? { 'nl-BE': `${e.id}-model` },
  });
  return {
    seed: 42,
    quota: { llm: { max: 100, windowMs: DAY } },
    selfHosted: {
      ...entry({ id: 'self-hosted', ...selfHosted }),
      id: 'self-hosted',
      baseUrl: 'http://127.0.0.1:51434/v1',
      timeoutMs: 1000,
    },
    fallbacks: fallbacks.map(entry),
  };
}

function setup(
  cfg: ProvidersConfig,
  providers: FakeLlmProvider[],
  quota: QuotaStore = createInMemoryQuotaStore({ limits: { llm: { max: 100, windowMs: DAY } } }),
  optIns: NonEuOptInReader = notOptedIn,
) {
  const logs: LlmLogRecord[] = [];
  const router = createLlmRouter({
    config: cfg,
    providers,
    quota,
    optIns,
    logger: { log: (r) => logs.push(r) },
    clearance: clearAll(cfg),
  });
  return { router, logs };
}

/** What the provider gate returns when every enabled fallback passed it. */
const clearAll = (cfg: ProvidersConfig): ProviderGateClearance => ({
  cleared: cfg.fallbacks.filter((f) => f.enabled).map((f) => f.id),
  hosts: {},
});

const down = (id: ProviderId) => new LlmProviderError(id, 'unavailable');

describe('LLM router: order (LLM-02, LLM-05)', () => {
  it('tries self-hosted first, even when fallbacks are configured', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    self.script({ content: 'from self' });
    const { router } = setup(config({ region: 'eu' }, [{ id: 'mistral', region: 'eu' }]), [
      mistral,
      self,
    ]);

    const response = await router.complete(euUser, { messages });
    expect(response).toMatchObject({
      content: 'from self',
      provider: 'self-hosted',
      region: 'eu',
      leftEu: false,
    });
    expect(mistral.calls).toHaveLength(0);
  });

  it('falls back in configured order when self-hosted fails', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openrouter = createFakeProvider({ id: 'openrouter', region: 'eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    self.script(down('self-hosted'));
    openrouter.script(down('openrouter'));
    mistral.script({ content: 'from mistral' });
    const order: string[] = [];
    for (const p of [self, openrouter, mistral]) {
      const complete = p.complete.bind(p);
      p.complete = (req) => (order.push(p.id), complete(req));
    }
    const cfg = config({ region: 'eu' }, [
      { id: 'openrouter', region: 'eu' },
      { id: 'mistral', region: 'eu' },
    ]);
    const { router } = setup(cfg, [mistral, openrouter, self]);

    const response = await router.complete(euUser, { messages });
    expect(response.provider).toBe('mistral');
    expect(order).toEqual(['self-hosted', 'openrouter', 'mistral']);
  });

  it('skips self-hosted when the locale is not enabled on it and uses an EU fallback', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    const cfg = config({ region: 'eu', models: { 'fr-BE': 'm' } }, [
      { id: 'mistral', region: 'eu' },
    ]);
    const { router } = setup(cfg, [self, mistral]);

    expect((await router.complete(euUser, { messages })).provider).toBe('mistral');
    expect(self.calls).toHaveLength(0);
    expect(mistral.calls[0]?.model).toBe('mistral-model');
  });

  it('skips disabled providers', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    self.script(down('self-hosted'));
    const cfg = config({ region: 'eu' }, [
      { id: 'openai', region: 'eu', enabled: false },
      { id: 'mistral', region: 'eu' },
    ]);
    const { router } = setup(cfg, [self, openai, mistral]);

    expect((await router.complete(euUser, { messages })).provider).toBe('mistral');
    expect(openai.calls).toHaveLength(0);
  });

  it('sends the per-locale model, temperature 0 and the configured seed (LLM-07)', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const schema = { name: 'steps', schema: { type: 'object' } };
    const { router } = setup(config({ region: 'eu' }), [self]);
    await router.complete(euUser, { messages, responseSchema: schema, maxTokens: 300 });
    expect(self.calls[0]).toEqual({
      model: 'self-hosted-model',
      messages,
      responseSchema: schema,
      maxTokens: 300,
      temperature: 0,
      seed: 42,
    });
  });

  it('reports LLM_UNAVAILABLE with the failure codes when every provider fails', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    self.script(new LlmProviderError('self-hosted', 'timeout'));
    mistral.script(new Error('unexpected adapter bug'));
    const { router } = setup(config({ region: 'eu' }, [{ id: 'mistral', region: 'eu' }]), [
      self,
      mistral,
    ]);

    const error = await router.complete(euUser, { messages }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmUnavailableError);
    expect(error).toMatchObject({
      code: 'LLM_UNAVAILABLE',
      attempts: [
        { provider: 'self-hosted', code: 'timeout' },
        { provider: 'mistral', code: 'unavailable' },
      ],
    });
  });

  it('reports LLM_NO_ELIGIBLE_PROVIDER when nothing may serve the request', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const { router } = setup(config({ region: 'eu', models: {} }), [self]);
    await expect(router.complete(euUser, { messages })).rejects.toBeInstanceOf(
      LlmNoEligibleProviderError,
    );
  });
});

describe('LLM router: EU boundary (PRV-04)', () => {
  function nonEuSetup(optIns: NonEuOptInReader = notOptedIn) {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    const anthropic = createFakeProvider({ id: 'anthropic', region: 'non-eu' });
    const gemini = createFakeProvider({ id: 'gemini', region: 'non-eu' });
    const cfg = config({ region: 'eu' }, [
      { id: 'openai', region: 'non-eu' },
      { id: 'anthropic', region: 'non-eu' },
      { id: 'gemini', region: 'non-eu' },
    ]);
    return {
      self,
      nonEu: [openai, anthropic, gemini],
      ...setup(cfg, [self, openai, anthropic, gemini], undefined, optIns),
    };
  }

  it('never calls a non-EU provider without opt-in, even when self-hosted is down', async () => {
    const { self, nonEu, router } = nonEuSetup();
    self.script(down('self-hosted'));

    await expect(router.complete(euUser, { messages })).rejects.toBeInstanceOf(LlmUnavailableError);
    for (const p of nonEu) expect(p.calls).toHaveLength(0);
  });

  it('never calls a non-EU provider without opt-in when it is the only one with the locale', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    const cfg = config({ region: 'eu', models: {} }, [{ id: 'openai', region: 'non-eu' }]);
    const { router } = setup(cfg, [self, openai]);

    await expect(router.complete(euUser, { messages })).rejects.toBeInstanceOf(
      LlmNoEligibleProviderError,
    );
    expect(openai.calls).toHaveLength(0);
  });

  it('uses a non-EU fallback after opt-in and marks the response leftEu', async () => {
    const { self, nonEu, router } = nonEuSetup(optedIn);
    self.script(down('self-hosted'));
    nonEu[0]?.script({ content: 'from openai' });

    const response = await router.complete(euUser, { messages });
    expect(response).toMatchObject({ provider: 'openai', region: 'non-eu', leftEu: true });
  });

  it('marks leftEu when a non-EU provider received the request but an EU one answered', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    self.script(down('self-hosted'));
    openai.script(new LlmProviderError('openai', 'http-error', { status: 500 }));
    const cfg = config({ region: 'eu' }, [
      { id: 'openai', region: 'non-eu' },
      { id: 'mistral', region: 'eu' },
    ]);
    const { router } = setup(cfg, [self, openai, mistral], undefined, optedIn);

    const response = await router.complete(euUser, { messages });
    expect(response).toMatchObject({ provider: 'mistral', region: 'eu', leftEu: true });
  });

  it('does not mark leftEu when the non-EU adapter refused before sending anything', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    self.script(down('self-hosted'));
    openai.script(new LlmProviderError('openai', 'refused'));
    const cfg = config({ region: 'eu' }, [
      { id: 'openai', region: 'non-eu' },
      { id: 'mistral', region: 'eu' },
    ]);
    const { router } = setup(cfg, [self, openai, mistral], undefined, optedIn);

    expect((await router.complete(euUser, { messages })).leftEu).toBe(false);
  });

  it('reports leftEu on LLM_UNAVAILABLE when a non-EU provider received the request', async () => {
    const { self, nonEu, router } = nonEuSetup(optedIn);
    self.script(down('self-hosted'));
    for (const p of nonEu) p.script(down(p.id));

    const error = await router.complete(euUser, { messages }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmUnavailableError);
    expect((error as LlmUnavailableError).leftEu).toBe(true);
  });

  it('treats a provider as non-EU when either its adapter or its config says so', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    self.script(down('self-hosted'));
    const cfg = config({ region: 'eu' }, [
      { id: 'openai', region: 'eu' },
      { id: 'mistral', region: 'non-eu' },
    ]);
    const { router } = setup(cfg, [self, openai, mistral]);

    await expect(router.complete(euUser, { messages })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(openai.calls).toHaveLength(0);
    expect(mistral.calls).toHaveLength(0);
  });
});

describe('LLM router: live opt-in (PRV-04, S-21)', () => {
  /** A reader backed by a mutable per-account map, counting its reads. */
  function switchableOptIn() {
    const allowed = new Map<string, boolean>();
    const reads: string[] = [];
    const reader: NonEuOptInReader = {
      nonEuAllowed: (userId) => {
        reads.push(userId);
        return Promise.resolve(allowed.get(userId) === true);
      },
    };
    return { allowed, reads, reader };
  }

  function selfDownSetup(optIns: NonEuOptInReader) {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    const cfg = config({ region: 'eu' }, [{ id: 'openai', region: 'non-eu' }]);
    return { self, openai, ...setup(cfg, [self, openai], undefined, optIns) };
  }

  it('revoking takes effect on the next call', async () => {
    const { allowed, reader } = switchableOptIn();
    const { self, openai, router } = selfDownSetup(reader);

    allowed.set('user-1', true);
    self.script(down('self-hosted'));
    const first = await router.complete(euUser, { messages });
    expect(first).toMatchObject({ provider: 'openai', leftEu: true });
    expect(openai.calls).toHaveLength(1);

    allowed.set('user-1', false);
    self.script(down('self-hosted'));
    await expect(router.complete(euUser, { messages })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(openai.calls).toHaveLength(1);
  });

  it('granting takes effect on the next call', async () => {
    const { allowed, reader } = switchableOptIn();
    const { self, openai, router } = selfDownSetup(reader);

    self.script(down('self-hosted'));
    await expect(router.complete(euUser, { messages })).rejects.toBeInstanceOf(LlmUnavailableError);
    allowed.set('user-1', true);
    self.script(down('self-hosted'));
    expect((await router.complete(euUser, { messages })).provider).toBe('openai');
    expect(openai.calls).toHaveLength(1);
  });

  it('reads the opt-in of the calling account', async () => {
    const { allowed, reads, reader } = switchableOptIn();
    const { self, openai, router } = selfDownSetup(reader);
    allowed.set('user-2', true);

    self.script(down('self-hosted'));
    await expect(router.complete(euUser, { messages })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(reads).toEqual(['user-1']);
    expect(openai.calls).toHaveLength(0);
  });

  it('reads the opt-in once per call, and not at all when an EU provider answers', async () => {
    const { allowed, reads, reader } = switchableOptIn();
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    const gemini = createFakeProvider({ id: 'gemini', region: 'non-eu' });
    const cfg = config({ region: 'eu' }, [
      { id: 'openai', region: 'non-eu' },
      { id: 'gemini', region: 'non-eu' },
    ]);
    const { router } = setup(cfg, [self, openai, gemini], undefined, reader);
    allowed.set('user-1', true);

    await router.complete(euUser, { messages });
    expect(reads).toEqual([]);

    self.script(down('self-hosted'));
    openai.script(down('openai'));
    expect((await router.complete(euUser, { messages })).provider).toBe('gemini');
    expect(reads).toEqual(['user-1']);
  });

  it('fails closed when the opt-in cannot be read', async () => {
    const failing: NonEuOptInReader = {
      nonEuAllowed: () => Promise.reject(new Error('database down')),
    };
    const { self, openai, router, logs } = selfDownSetup(failing);
    self.script(down('self-hosted'));

    await expect(router.complete(euUser, { messages })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(openai.calls).toHaveLength(0);
    expect(logs).toContainEqual({
      event: 'llm.route.skip',
      provider: 'openai',
      reason: 'non-eu-opt-in-unavailable',
    });
  });

  it('fails closed, and still tries EU fallbacks, when the reader throws synchronously', async () => {
    const throwing: NonEuOptInReader = {
      nonEuAllowed: () => {
        throw new Error('not a promise');
      },
    };
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    self.script(down('self-hosted'));
    const cfg = config({ region: 'eu' }, [
      { id: 'openai', region: 'non-eu' },
      { id: 'mistral', region: 'eu' },
    ]);
    const { router, logs } = setup(cfg, [self, openai, mistral], undefined, throwing);

    expect((await router.complete(euUser, { messages })).provider).toBe('mistral');
    expect(openai.calls).toHaveLength(0);
    expect(logs).toContainEqual({
      event: 'llm.route.skip',
      provider: 'openai',
      reason: 'non-eu-opt-in-unavailable',
    });
  });

  describe('read timeout', () => {
    const never: NonEuOptInReader = { nonEuAllowed: () => new Promise<boolean>(() => {}) };

    it('counts a reader that never answers as off after the default timeout', async () => {
      vi.useFakeTimers();
      try {
        const { self, openai, router, logs } = selfDownSetup(never);
        self.script(down('self-hosted'));
        const call = router.complete(euUser, { messages });
        const settled = expect(call).rejects.toBeInstanceOf(LlmUnavailableError);
        await vi.advanceTimersByTimeAsync(NON_EU_OPT_IN_READ_TIMEOUT_MS);
        await settled;
        expect(openai.calls).toHaveLength(0);
        expect(logs).toContainEqual({
          event: 'llm.route.skip',
          provider: 'openai',
          reason: 'non-eu-opt-in-unavailable',
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it('still waits just under the timeout', async () => {
      vi.useFakeTimers();
      try {
        let answer: (allowed: boolean) => void = () => {};
        const slow: NonEuOptInReader = {
          nonEuAllowed: () => new Promise<boolean>((resolve) => (answer = resolve)),
        };
        const { self, router } = selfDownSetup(slow);
        self.script(down('self-hosted'));
        const call = router.complete(euUser, { messages });
        await vi.advanceTimersByTimeAsync(NON_EU_OPT_IN_READ_TIMEOUT_MS - 1);
        answer(true);
        expect((await call).provider).toBe('openai');
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('takes a shorter timeout from the options, and a late yes does not count', async () => {
      vi.useFakeTimers();
      try {
        let answer: (allowed: boolean) => void = () => {};
        const late: NonEuOptInReader = {
          nonEuAllowed: () => new Promise<boolean>((resolve) => (answer = resolve)),
        };
        const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
        const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
        const cfg = config({ region: 'eu' }, [{ id: 'openai', region: 'non-eu' }]);
        const router = createLlmRouter({
          config: cfg,
          clearance: clearAll(cfg),
          providers: [self, openai],
          quota: createInMemoryQuotaStore({ limits: { llm: { max: 100, windowMs: DAY } } }),
          optIns: late,
          optInReadTimeoutMs: 50,
          logger: { log: () => {} },
        });
        self.script(down('self-hosted'));
        const call = router.complete(euUser, { messages });
        const settled = expect(call).rejects.toBeInstanceOf(LlmUnavailableError);
        await vi.advanceTimersByTimeAsync(50);
        answer(true);
        await settled;
        expect(openai.calls).toHaveLength(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('does not read the opt-in for the context: a caller cannot pass it in', async () => {
    const { self, openai, router } = selfDownSetup(notOptedIn);
    self.script(down('self-hosted'));
    const sneaky = { ...euUser, nonEuOptIn: true } as RouteContext;

    await expect(router.complete(sneaky, { messages })).rejects.toBeInstanceOf(LlmUnavailableError);
    expect(openai.calls).toHaveLength(0);
  });
});

describe('LLM router: logging', () => {
  it('logs the configured model ID, never free text the server put in its model field', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    self.script({ content: '{}', model: 'Tanden poetsen voor Lukas' });
    const { router, logs } = setup(config({ region: 'eu' }), [self]);

    const response = await router.complete(euUser, { messages });
    expect(response.model).toBe('Tanden poetsen voor Lukas');
    expect(logs).toMatchObject([{ event: 'llm.call', model: 'self-hosted-model' }]);
  });
});

describe('LLM router: quota (MON-03)', () => {
  it('checks the quota before each call, fallbacks included', async () => {
    const consumed: string[] = [];
    const quota: QuotaStore = {
      consume: async (userId, kind) => {
        consumed.push(`${userId}:${kind}`);
        return { allowed: true, remaining: 10, resetsAt: new Date(0) };
      },
      refund: async () => undefined,
    };
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    self.script(down('self-hosted'));
    const { router } = setup(
      config({ region: 'eu' }, [{ id: 'mistral', region: 'eu' }]),
      [self, mistral],
      quota,
    );

    await router.complete(euUser, { messages });
    expect(consumed).toEqual(['user-1:llm', 'user-1:llm']);
  });

  it('throws LLM_QUOTA_EXCEEDED and calls no provider when the quota is used up', async () => {
    const quota = createInMemoryQuotaStore({ limits: { llm: { max: 1, windowMs: DAY } } });
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const { router } = setup(config({ region: 'eu' }), [self], quota);

    await router.complete(euUser, { messages });
    const error = await router.complete(euUser, { messages }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmQuotaExceededError);
    expect(error).toMatchObject({ code: 'LLM_QUOTA_EXCEEDED' });
    expect(self.calls).toHaveLength(1);
  });

  it('stops before the fallback when the first attempt used the last unit', async () => {
    const quota = createInMemoryQuotaStore({ limits: { llm: { max: 1, windowMs: DAY } } });
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    self.script(down('self-hosted'));
    const { router } = setup(
      config({ region: 'eu' }, [{ id: 'mistral', region: 'eu' }]),
      [self, mistral],
      quota,
    );

    await expect(router.complete(euUser, { messages })).rejects.toBeInstanceOf(
      LlmQuotaExceededError,
    );
    expect(mistral.calls).toHaveLength(0);
  });

  it('gives the unit back when an adapter refuses before sending anything', async () => {
    const quota = createInMemoryQuotaStore({ limits: { llm: { max: 1, windowMs: DAY } } });
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    self.script(new LlmProviderError('self-hosted', 'refused'));
    mistral.script({ content: 'from mistral' });
    const { router } = setup(
      config({ region: 'eu' }, [{ id: 'mistral', region: 'eu' }]),
      [self, mistral],
      quota,
    );

    await expect(router.complete(euUser, { messages })).resolves.toMatchObject({
      provider: 'mistral',
    });
  });

  it('gives the unit back when an adapter fails on its own config before sending', async () => {
    const quota = createInMemoryQuotaStore({ limits: { llm: { max: 1, windowMs: DAY } } });
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    self.script(down('self-hosted'));
    openai.script(new LlmConfigError(['openai: base URL host is not allowed']));
    const cfg = config({ region: 'eu', models: {} }, [{ id: 'openai', region: 'non-eu' }]);
    const { router } = setup(cfg, [self, openai], quota, optedIn);

    const error = await router.complete(euUser, { messages }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmUnavailableError);
    expect(error).toMatchObject({
      leftEu: false,
      attempts: [{ provider: 'openai', code: 'refused' }],
    });
    // The unit came back, so the next call is still allowed.
    openai.script({ content: 'ok' });
    await expect(router.complete(euUser, { messages })).resolves.toMatchObject({ leftEu: true });
  });

  it('reports leftEu on LLM_QUOTA_EXCEEDED when a non-EU provider already got the request', async () => {
    const quota = createInMemoryQuotaStore({ limits: { llm: { max: 1, windowMs: DAY } } });
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    const mistral = createFakeProvider({ id: 'mistral', region: 'eu' });
    openai.script(new LlmProviderError('openai', 'http-error', { status: 500 }));
    const cfg = config({ region: 'eu', models: {} }, [
      { id: 'openai', region: 'non-eu' },
      { id: 'mistral', region: 'eu' },
    ]);
    const { router } = setup(cfg, [self, openai, mistral], quota, optedIn);

    const error = await router.complete(euUser, { messages }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmQuotaExceededError);
    expect((error as LlmQuotaExceededError).leftEu).toBe(true);
    expect(mistral.calls).toHaveLength(0);
  });

  it('reports leftEu false on LLM_QUOTA_EXCEEDED when nothing left the EU', async () => {
    const quota = createInMemoryQuotaStore({ limits: { llm: { max: 0, windowMs: DAY } } });
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const { router } = setup(config({ region: 'eu' }), [self], quota);

    const error = await router.complete(euUser, { messages }).catch((e: unknown) => e);
    expect((error as LlmQuotaExceededError).leftEu).toBe(false);
  });
});

describe('LLM router: provider gate clearance (S-13 review)', () => {
  const self = () => createFakeProvider({ id: 'self-hosted', region: 'eu' });
  const openaiCfg = () => config({ region: 'eu' }, [{ id: 'openai', region: 'non-eu' }]);
  const base = (cfg: ProvidersConfig) => ({
    config: cfg,
    providers: [self(), createFakeProvider({ id: 'openai', region: 'non-eu' })],
    quota: createInMemoryQuotaStore({ limits: { llm: { max: 100, windowMs: DAY } } }),
    optIns: optedIn,
    logger: { log: () => undefined },
  });

  it('is closed by default: without a gate result no enabled fallback may run', () => {
    expect(() => createLlmRouter(base(openaiCfg()))).toThrow(LlmConfigError);
    expect(() => createLlmRouter(base(openaiCfg()))).toThrow(
      /openai is enabled but the provider gate did not clear it/,
    );
  });

  it('throws when the gate result does not clear the enabled fallback', () => {
    const clearance: ProviderGateClearance = { cleared: ['mistral'], hosts: {} };
    expect(() => createLlmRouter({ ...base(openaiCfg()), clearance })).toThrow(LlmConfigError);
  });

  it('runs the fallback when the gate cleared it', async () => {
    const cfg = config({ region: 'eu', models: {} }, [{ id: 'openai', region: 'non-eu' }]);
    const router = createLlmRouter({
      ...base(cfg),
      clearance: { cleared: ['openai'], hosts: {} },
    });
    await expect(router.complete(euUser, { messages })).resolves.toMatchObject({
      provider: 'openai',
    });
  });

  it('needs no clearance for self-hosted or for disabled fallbacks', () => {
    const cfg = config({ region: 'eu' }, [{ id: 'openai', region: 'non-eu', enabled: false }]);
    expect(() => createLlmRouter(base(cfg))).not.toThrow();
  });
});

describe('LLM router: configured model ID and targets (S-12)', () => {
  it('returns the configured model ID next to the model the server reports', async () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    self.script({ content: '{}', model: 'server-free-text:latest' });
    const { router } = setup(config({ region: 'eu' }), [self]);
    const response = await router.complete(euUser, { messages });
    expect(response.modelId).toBe('self-hosted-model');
    expect(response.model).toBe('server-free-text:latest');
  });

  it('lists enabled targets with a model for the locale, in routing order', () => {
    const cfg = config({ region: 'eu' }, [
      { id: 'openai', region: 'non-eu', enabled: false },
      { id: 'mistral', region: 'non-eu' },
      { id: 'gemini', region: 'non-eu', models: { 'fr-BE': 'g' } },
    ]);
    expect(routeTargets(cfg, 'nl-BE')).toEqual([
      { provider: 'self-hosted', model: 'self-hosted-model' },
      { provider: 'mistral', model: 'mistral-model' },
    ]);
    expect(routeTargets(cfg, 'fr-BE')).toEqual([{ provider: 'gemini', model: 'g' }]);
  });

  it('carries the self-hosted thinking setting on its target (QA1-3, cache key)', () => {
    const cfg = config({ region: 'eu' });
    cfg.selfHosted.thinking = false;
    expect(routeTargets(cfg, 'nl-BE')).toEqual([
      { provider: 'self-hosted', model: 'self-hosted-model', thinking: false },
    ]);
  });
});

describe('LLM router: construction', () => {
  it('refuses an enabled provider that has no adapter (for example openai before S-13)', () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    expect(() =>
      setup(config({ region: 'eu' }, [{ id: 'openai', region: 'non-eu' }]), [self]),
    ).toThrow(LlmConfigError);
  });

  it('allows disabled config entries without an adapter', () => {
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const cfg = config({ region: 'eu' }, [{ id: 'gemini', region: 'non-eu', enabled: false }]);
    expect(() => setup(cfg, [self])).not.toThrow();
  });

  it('refuses two adapters with the same ID', () => {
    const a = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    const b = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    expect(() => setup(config({ region: 'eu' }), [a, b])).toThrow(LlmConfigError);
  });
});

describe('LLM router: caller abort (S11-10, S-22)', () => {
  /** A provider that records the call options and answers as told. */
  function recordingProvider(id: ProviderId, behaviour: () => Promise<string>) {
    const provider = createFakeProvider({ id, region: 'eu' });
    const signals: (AbortSignal | undefined)[] = [];
    provider.complete = async (request, options) => {
      provider.calls.push(request);
      signals.push(options?.signal);
      const content = await behaviour();
      return {
        content,
        model: request.model,
        usage: { promptTokens: null, completionTokens: null },
      };
    };
    return { provider, signals };
  }

  it('passes the caller signal to the provider', async () => {
    const self = recordingProvider('self-hosted', async () => 'ok');
    const { router } = setup(config({ region: 'eu' }), [self.provider]);
    const controller = new AbortController();
    await router.complete(euUser, { messages, signal: controller.signal });
    expect(self.signals).toEqual([controller.signal]);
  });

  it('stops on caller abort and tries no fallback', async () => {
    const controller = new AbortController();
    const self = recordingProvider('self-hosted', async () => {
      controller.abort();
      throw new LlmProviderError('self-hosted', 'unavailable');
    });
    const mistral = recordingProvider('mistral', async () => 'from mistral');
    const quota = createInMemoryQuotaStore({ limits: { llm: { max: 100, windowMs: DAY } } });
    const consume = vi.spyOn(quota, 'consume');
    const { router } = setup(
      config({ region: 'eu' }, [{ id: 'mistral', region: 'eu' }]),
      [self.provider, mistral.provider],
      quota,
    );
    await expect(
      router.complete(euUser, { messages, signal: controller.signal }),
    ).rejects.toBeInstanceOf(LlmAbortedError);
    expect(mistral.provider.calls).toHaveLength(0);
    expect(consume).toHaveBeenCalledTimes(1);
  });

  it('sends nothing for a signal that is already aborted', async () => {
    const self = recordingProvider('self-hosted', async () => 'ok');
    const { router } = setup(config({ region: 'eu' }), [self.provider]);
    await expect(
      router.complete(euUser, { messages, signal: AbortSignal.abort() }),
    ).rejects.toBeInstanceOf(LlmAbortedError);
    expect(self.provider.calls).toHaveLength(0);
  });

  it('reports leftEu when a non-EU attempt ran before the abort', async () => {
    const controller = new AbortController();
    const self = createFakeProvider({ id: 'self-hosted', region: 'eu' });
    self.script(down('self-hosted'));
    const openai = createFakeProvider({ id: 'openai', region: 'non-eu' });
    openai.complete = async () => {
      controller.abort();
      throw new LlmProviderError('openai', 'timeout');
    };
    const { router } = setup(
      config({ region: 'eu' }, [{ id: 'openai', region: 'non-eu' }]),
      [self, openai],
      undefined,
      optedIn,
    );
    const error: unknown = await router
      .complete(euUser, { messages, signal: controller.signal })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmAbortedError);
    expect((error as LlmAbortedError).leftEu).toBe(true);
  });
});
