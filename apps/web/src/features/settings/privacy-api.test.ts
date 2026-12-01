import { OPT_IN_WORDING_VERSIONS } from '@picto/i18n';
import { describe, expect, it } from 'vitest';
import { PRIVACY_SETTINGS_URL, changeOptIn, fetchPrivacySettings } from './privacy-api';

const settings = {
  optIns: {
    'non-eu-providers': {
      granted: true,
      outdatedGrant: false,
      wordingVersion: OPT_IN_WORDING_VERSIONS['non-eu-providers'],
      changedAt: '2026-11-02T08:00:00.000Z',
      revision: 7,
    },
    'model-improvement': {
      granted: false,
      outdatedGrant: true,
      wordingVersion: OPT_IN_WORDING_VERSIONS['model-improvement'],
      changedAt: null,
      revision: 0,
    },
  },
  providers: [
    { id: 'self-hosted', region: 'eu', enabled: true },
    { id: 'openai', region: 'non-eu', enabled: false },
  ],
};

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function fakeFetch(status: number, body?: unknown) {
  const calls: Call[] = [];
  const impl = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { impl: impl as typeof fetch, calls };
}

describe('fetchPrivacySettings', () => {
  it('returns both opt-ins and the provider list from the API', async () => {
    const { impl, calls } = fakeFetch(200, settings);
    expect(await fetchPrivacySettings(impl)).toEqual(settings);
    expect(calls[0]?.url).toBe(PRIVACY_SETTINGS_URL);
  });

  it('tells a missing login apart', async () => {
    expect(await fetchPrivacySettings(fakeFetch(401).impl)).toBe('login-required');
  });

  it.each([
    [
      'a missing opt-in',
      { ...settings, optIns: { 'non-eu-providers': settings.optIns['non-eu-providers'] } },
    ],
    [
      'a string granted',
      {
        ...settings,
        optIns: {
          ...settings.optIns,
          'model-improvement': { ...settings.optIns['model-improvement'], granted: 'no' },
        },
      },
    ],
    [
      'an unknown region',
      { ...settings, providers: [{ id: 'openai', region: 'us', enabled: true }] },
    ],
    ['no provider list', { optIns: settings.optIns }],
    [
      'no revision',
      {
        ...settings,
        optIns: {
          ...settings.optIns,
          'non-eu-providers': { ...settings.optIns['non-eu-providers'], revision: undefined },
        },
      },
    ],
    [
      'a negative revision',
      {
        ...settings,
        optIns: {
          ...settings.optIns,
          'non-eu-providers': { ...settings.optIns['non-eu-providers'], revision: -1 },
        },
      },
    ],
    [
      'no outdatedGrant flag',
      {
        ...settings,
        optIns: {
          ...settings.optIns,
          'non-eu-providers': { granted: true, wordingVersion: 'v', changedAt: null },
        },
      },
    ],
  ])('throws on %s', async (_label, body) => {
    await expect(fetchPrivacySettings(fakeFetch(200, body).impl)).rejects.toThrow();
  });

  it('throws on a server error', async () => {
    await expect(fetchPrivacySettings(fakeFetch(500).impl)).rejects.toThrow();
  });
});

describe('changeOptIn', () => {
  it('sends the wording version, the language it was shown in and the revision seen', async () => {
    const { impl, calls } = fakeFetch(200, { optIn: settings.optIns['non-eu-providers'] });
    expect(await changeOptIn('non-eu-providers', true, 7, 'en', impl)).toEqual({
      optIn: settings.optIns['non-eu-providers'],
    });
    expect(calls[0]?.url).toBe(`${PRIVACY_SETTINGS_URL}/opt-ins/non-eu-providers`);
    expect(calls[0]?.init?.method).toBe('PUT');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      granted: true,
      wordingVersion: OPT_IN_WORDING_VERSIONS['non-eu-providers'],
      locale: 'en',
      revision: 7,
    });
  });

  it('reports a change made elsewhere (409 opt-in-revision-conflict) as conflict', async () => {
    const res = fakeFetch(409, {
      error: 'opt-in-revision-conflict',
      optIn: settings.optIns['non-eu-providers'],
    });
    expect(await changeOptIn('non-eu-providers', false, 3, 'nl', res.impl)).toBe('conflict');
  });

  it('reports changed wording (409 opt-in-wording-outdated) as outdated', async () => {
    const res = fakeFetch(409, { error: 'opt-in-wording-outdated', wordingVersion: 'v' });
    expect(await changeOptIn('non-eu-providers', true, 3, 'nl', res.impl)).toBe('outdated');
  });

  it.each([
    [409, 'outdated'],
    [401, 'login-required'],
    [500, 'failed'],
  ] as const)('maps HTTP %i to %s', async (status, result) => {
    expect(await changeOptIn('model-improvement', false, 0, 'nl', fakeFetch(status).impl)).toBe(
      result,
    );
  });

  it('reports a network failure as failed', async () => {
    const broken = (() => Promise.reject(new Error('offline'))) as typeof fetch;
    expect(await changeOptIn('model-improvement', true, 0, 'nl', broken)).toBe('failed');
  });
});
