import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ADAPTER_REGIONS_PATH,
  PROVIDERS_CONFIG_PATH,
  PROVIDER_IDS,
  adapterRegionsFrom,
  providerListFrom,
  readAdapterRegions,
  readProviderList,
} from './index.js';

describe('PROVIDER_IDS', () => {
  // The compiled API cannot import the packages/llm source (S05-11), so this reads it.
  it('is the list of packages/llm', () => {
    const source = readFileSync(
      new URL('../../../../../packages/llm/src/types.ts', import.meta.url),
      'utf8',
    );
    const list = /PROVIDER_IDS = \[([^\]]*)\]/.exec(source)?.[1] ?? '';
    expect([...list.matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual([...PROVIDER_IDS]);
  });
});

const LOCAL = 'http://127.0.0.1:51434/v1';

const valid = {
  selfHosted: { enabled: true, region: 'eu', baseUrl: LOCAL },
  fallbacks: [
    { id: 'openrouter', enabled: false, region: 'non-eu' },
    { id: 'mistral', enabled: true, region: 'non-eu' },
  ],
};

describe('provider list from the router config (S-21)', () => {
  it('lists self-hosted first, then the fallbacks in routing order', () => {
    expect(providerListFrom(valid)).toEqual([
      { id: 'self-hosted', region: 'eu', enabled: true },
      { id: 'openrouter', region: 'non-eu', enabled: false },
      { id: 'mistral', region: 'non-eu', enabled: true },
    ]);
  });

  it('reads the example config of packages/llm: every hosted fallback disabled and non-EU', async () => {
    const list = await readProviderList(PROVIDERS_CONFIG_PATH);
    expect(list[0]).toEqual({ id: 'self-hosted', region: 'eu', enabled: true });
    expect(list.slice(1).map((p) => p.id)).toEqual([
      'openrouter',
      'openai',
      'gemini',
      'anthropic',
      'mistral',
    ]);
    for (const p of list.slice(1)) expect(p).toMatchObject({ region: 'non-eu', enabled: false });
  });

  it('shows non-EU when the adapter says so, even if the config says EU (S21-9)', () => {
    const list = providerListFrom({
      selfHosted: { enabled: true, region: 'eu', baseUrl: LOCAL },
      fallbacks: [
        { id: 'mistral', enabled: false, region: 'eu' },
        { id: 'openai', enabled: false, region: 'eu' },
      ],
    });
    expect(list).toEqual([
      { id: 'self-hosted', region: 'eu', enabled: true },
      { id: 'mistral', region: 'non-eu', enabled: false },
      { id: 'openai', region: 'non-eu', enabled: false },
    ]);
  });

  it('shows non-EU when the config says so, even for an EU adapter', () => {
    const list = providerListFrom(
      { selfHosted: { enabled: true, region: 'non-eu' }, fallbacks: [] },
      { ...readAdapterRegions(), 'self-hosted': 'eu' },
    );
    expect(list[0]).toEqual({ id: 'self-hosted', region: 'non-eu', enabled: true });
  });

  it('shows self-hosted as non-EU when its base URL points at a public host (S-13 review)', () => {
    for (const baseUrl of ['https://api.openai.com/v1', 'https://self-hosted-llm.invalid/v1']) {
      const list = providerListFrom({
        selfHosted: { enabled: true, region: 'eu', baseUrl },
        fallbacks: [],
      });
      expect(list[0]).toEqual({ id: 'self-hosted', region: 'non-eu', enabled: true });
    }
  });

  it('shows self-hosted as non-EU without a readable base URL (fail closed)', () => {
    const list = providerListFrom({ selfHosted: { enabled: true, region: 'eu' }, fallbacks: [] });
    expect(list[0]?.region).toBe('non-eu');
  });

  it('shows self-hosted on a host written on its register row as EU', () => {
    const json = {
      selfHosted: { enabled: true, region: 'eu', baseUrl: 'https://llm.own-servers.example/v1' },
      fallbacks: [],
    };
    expect(providerListFrom(json)[0]?.region).toBe('non-eu');
    const listed = providerListFrom(json, readAdapterRegions(), {
      selfHostedEuHosts: ['llm.own-servers.example'],
    });
    expect(listed[0]?.region).toBe('eu');
  });

  it('reads the adapter regions of packages/llm, the file its adapters declare from', () => {
    const regions = readAdapterRegions(ADAPTER_REGIONS_PATH);
    expect(Object.keys(regions).sort()).toEqual([...PROVIDER_IDS].sort());
    expect(regions['self-hosted']).toBe('eu');
  });

  it('refuses an adapter regions file that misses a provider or has an unknown region', () => {
    expect(() => adapterRegionsFrom({ 'self-hosted': 'eu' })).toThrow(/adapter regions/);
    const all = Object.fromEntries(PROVIDER_IDS.map((id) => [id, 'non-eu']));
    expect(() => adapterRegionsFrom({ ...all, openai: 'us' })).toThrow(/adapter regions/);
  });

  it.each([
    ['no object', null],
    ['no selfHosted', { fallbacks: [] }],
    ['no fallbacks array', { selfHosted: valid.selfHosted }],
    [
      'an unknown provider',
      { ...valid, fallbacks: [{ id: 'acme', enabled: false, region: 'eu' }] },
    ],
    [
      'self-hosted as a fallback',
      { ...valid, fallbacks: [{ id: 'self-hosted', enabled: false, region: 'eu' }] },
    ],
    [
      'a provider listed twice',
      {
        ...valid,
        fallbacks: [
          { id: 'openai', enabled: false, region: 'non-eu' },
          { id: 'openai', enabled: false, region: 'non-eu' },
        ],
      },
    ],
    ['an unknown region', { ...valid, selfHosted: { enabled: true, region: 'us' } }],
    ['a non-boolean enabled', { ...valid, selfHosted: { enabled: 'yes', region: 'eu' } }],
  ])('refuses %s', (_label, json) => {
    expect(() => providerListFrom(json)).toThrow(/providers config/);
  });
});
