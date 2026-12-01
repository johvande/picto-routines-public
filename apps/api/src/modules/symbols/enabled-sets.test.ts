import { describe, expect, it } from 'vitest';
import {
  enabledSetsFor,
  readEnabledSets,
  readSymbolSetProfile,
  symbolSetProfileFor,
} from './index.js';

const config = {
  profiles: {
    dev: { release: false, enabledSets: [{ setId: 'demo-set', setVersion: '1.0.0' }] },
    live: { release: true, enabledSets: [] },
  },
};

describe('enabledSetsFor', () => {
  it('returns the enabled sets of the profile', () => {
    expect(enabledSetsFor(config, 'dev')).toEqual([{ setId: 'demo-set', setVersion: '1.0.0' }]);
    expect(enabledSetsFor(config, 'live')).toEqual([]);
  });

  it('throws for an unknown profile, also for inherited object keys', () => {
    expect(() => enabledSetsFor(config, 'nope')).toThrow(/unknown profile nope/);
    expect(() => enabledSetsFor(config, 'toString')).toThrow(/unknown profile/);
  });

  it.each([
    ['no profiles', {}],
    ['enabledSets not an array', { profiles: { dev: { enabledSets: {} } } }],
    [
      'set without version',
      { profiles: { dev: { release: false, enabledSets: [{ setId: 'x' }] } } },
    ],
    // Same rules as the licence gate's parser, so a config the gate refuses cannot start the API.
    ['release not a boolean', { profiles: { dev: { release: 'no', enabledSets: [] } } }],
    [
      'the same set twice',
      {
        profiles: {
          dev: {
            release: false,
            enabledSets: [
              { setId: 'x', setVersion: '1' },
              { setId: 'x', setVersion: '1' },
            ],
          },
        },
      },
    ],
  ])('rejects a config with %s', (_name, json) => {
    expect(() => enabledSetsFor(json, 'dev')).toThrow(/symbol-sets config/);
  });
});

describe('symbolSetProfileFor', () => {
  it('returns the release flag with the enabled sets', () => {
    expect(symbolSetProfileFor(config, 'dev')).toEqual({
      release: false,
      enabledSets: [{ setId: 'demo-set', setVersion: '1.0.0' }],
    });
    expect(symbolSetProfileFor(config, 'live')).toEqual({ release: true, enabledSets: [] });
  });
});

describe('readEnabledSets', () => {
  it('reads the committed config/symbol-sets.json', async () => {
    expect(await readEnabledSets('production')).toEqual([]);
    expect((await readEnabledSets('development')).length).toBeGreaterThan(0);
  });

  it('reads the release flag of the committed profiles', async () => {
    expect((await readSymbolSetProfile('production')).release).toBe(true);
    expect((await readSymbolSetProfile('development')).release).toBe(false);
  });
});
