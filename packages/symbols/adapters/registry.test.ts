import { describe, expect, it } from 'vitest';
import { MemoryAssetStore } from '../src/assets.js';
import { MemorySymbolRepository } from '../src/repository.js';
import { ADAPTERS, adapterFor } from './index.js';

const deps = {
  repo: new MemorySymbolRepository(),
  assets: new MemoryAssetStore(),
  reportDir: '/tmp',
};

describe('adapter registry', () => {
  it('registers each adapter under its own set ID', () => {
    for (const [setId, create] of Object.entries(ADAPTERS)) expect(create(deps).setId).toBe(setId);
  });

  it('names the available sets when asked for an unknown one', () => {
    expect(() => adapterFor('no-such-set', deps)).toThrow(/no-such-set.*available/);
  });
});
