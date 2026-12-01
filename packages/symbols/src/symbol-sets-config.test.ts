import { describe, expect, it } from 'vitest';
import {
  SymbolSetConfigError,
  loadSymbolSetConfig,
  parseSymbolSetConfig,
  profileFor,
} from './symbol-sets-config.js';

const valid = {
  profiles: {
    dev: { release: false, enabledSets: [{ setId: 'demo-set', setVersion: '1.0.0' }] },
    live: { release: true, enabledSets: [] },
  },
};

describe('parseSymbolSetConfig', () => {
  it('returns the profiles of a valid config', () => {
    expect(parseSymbolSetConfig(valid)).toEqual(valid.profiles);
  });

  it.each([
    ['not an object', 'x'],
    ['no profiles', {}],
    ['profiles not an object', { profiles: [] }],
    ['release not a boolean', { profiles: { a: { release: 'yes', enabledSets: [] } } }],
    ['enabledSets missing', { profiles: { a: { release: true } } }],
    ['set without version', { profiles: { a: { release: true, enabledSets: [{ setId: 'x' }] } } }],
    [
      'empty set ID',
      { profiles: { a: { release: true, enabledSets: [{ setId: '', setVersion: '1' }] } } },
    ],
    [
      'same set twice',
      {
        profiles: {
          a: {
            release: true,
            enabledSets: [
              { setId: 'x', setVersion: '1' },
              { setId: 'x', setVersion: '1' },
            ],
          },
        },
      },
    ],
  ])('rejects %s', (_name, json) => {
    expect(() => parseSymbolSetConfig(json)).toThrow(SymbolSetConfigError);
  });
});

describe('profileFor', () => {
  it('returns the named profile', () => {
    expect(profileFor(parseSymbolSetConfig(valid), 'live')).toEqual({
      release: true,
      enabledSets: [],
    });
  });

  it('throws for an unknown profile, also for inherited object keys', () => {
    const config = parseSymbolSetConfig(valid);
    expect(() => profileFor(config, 'nope')).toThrow(SymbolSetConfigError);
    expect(() => profileFor(config, 'constructor')).toThrow(SymbolSetConfigError);
  });
});

describe('committed config/symbol-sets.json', () => {
  it('has development and test as non-release profiles', async () => {
    const config = await loadSymbolSetConfig();
    expect(profileFor(config, 'development').release).toBe(false);
    expect(profileFor(config, 'test').release).toBe(false);
  });

  it('makes staging and production release profiles that enable no set yet', async () => {
    // No set is commercially cleared yet (PIC-08, ADR-0082). Enabling one here needs the
    // set's own ADR and a cleared licence record.
    const config = await loadSymbolSetConfig();
    for (const name of ['staging', 'production']) {
      expect(profileFor(config, name)).toEqual({ release: true, enabledSets: [] });
    }
  });
});
