import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryAssetStore } from './assets.js';
import { importBundle } from './import.js';
import { checkLicences, formatLicenceProblem } from './licence-gate.js';
import { MemorySymbolRepository } from './repository.js';
import type { SymbolBundle, SymbolLicence } from './types.js';

const cleared: SymbolLicence = {
  spdxOrName: 'LicenseRef-signed',
  attribution: 'Cleared test set',
  commercialUseCleared: true,
};
const uncleared: SymbolLicence = { ...cleared, commercialUseCleared: false };

const open = { setId: 'gate-open', setVersion: '1' };
const closed = { setId: 'gate-closed', setVersion: '1' };
const mixed = { setId: 'gate-mixed', setVersion: '1' };

function bundle(set: { setId: string; setVersion: string }, licence: SymbolLicence): SymbolBundle {
  return {
    set: { ...set, name: `${set.setId} test`, licence },
    symbols: ['a', 'b'].map((symbolId) => ({
      symbolId,
      asset: { format: 'svg', bytes: new TextEncoder().encode(`<svg id="${symbolId}"/>`) },
      conceptIds: ['daily.get-up'],
      keywords: { 'nl-BE': ['opstaan'] },
      tags: { colour: 'colour' },
    })),
  };
}

/** The importer copies the set licence to every record, so a record that differs is faked here. */
class MixedLicenceRepository extends MemorySymbolRepository {
  override async listSymbols(setId: string, setVersion: string) {
    const records = await super.listSymbols(setId, setVersion);
    if (setId !== mixed.setId) return records;
    return records.map((r) =>
      r.symbolId === 'b' ? { ...r, licence: { ...r.licence, commercialUseCleared: false } } : r,
    );
  }
}

let repo: MemorySymbolRepository;

beforeEach(async () => {
  repo = new MixedLicenceRepository();
  await repo.upsertConcepts([
    {
      id: 'daily.get-up',
      category: 'daily',
      partOfDay: [],
      deprecated: false,
      labels: { 'nl-BE': { label: 'Opstaan', synonyms: [], reviewStatus: 'draft' } },
    },
  ]);
  const deps = {
    repo,
    assets: new MemoryAssetStore(),
    reportDir: await mkdtemp(join(tmpdir(), 'gate-')),
  };
  await importBundle(bundle(open, cleared), deps);
  await importBundle(bundle(closed, uncleared), deps);
  await importBundle(bundle(mixed, cleared), deps);
});

describe('checkLicences in a release profile', () => {
  it('passes when every enabled set is imported and cleared', async () => {
    const result = await checkLicences(repo, { release: true, enabledSets: [open] });
    expect(result).toEqual({ ok: true, release: true, problems: [] });
  });

  it('fails when an enabled set has commercialUseCleared false', async () => {
    const result = await checkLicences(repo, { release: true, enabledSets: [open, closed] });
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([{ ...closed, reason: 'not-cleared' }]);
  });

  it('fails when a symbol record of a cleared set is not cleared', async () => {
    const result = await checkLicences(repo, { release: true, enabledSets: [mixed] });
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([{ ...mixed, reason: 'symbols-not-cleared', count: 1 }]);
  });

  it('fails when an enabled set is not imported', async () => {
    const missing = { setId: 'gate-open', setVersion: '2' };
    const result = await checkLicences(repo, { release: true, enabledSets: [missing] });
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([{ ...missing, reason: 'not-imported' }]);
  });

  it('fails when no set is enabled', async () => {
    const result = await checkLicences(repo, { release: true, enabledSets: [] });
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([{ reason: 'no-enabled-set' }]);
  });
});

describe('checkLicences in a non-release profile', () => {
  it('reports the same problems but passes, so dev and test keep working', async () => {
    const result = await checkLicences(repo, { release: false, enabledSets: [closed] });
    expect(result).toEqual({
      ok: true,
      release: false,
      problems: [{ ...closed, reason: 'not-cleared' }],
    });
  });

  it('does not ask for an enabled set', async () => {
    expect(await checkLicences(repo, { release: false, enabledSets: [] })).toEqual({
      ok: true,
      release: false,
      problems: [],
    });
  });
});

describe('formatLicenceProblem', () => {
  it('names set, version and reason only', () => {
    expect(formatLicenceProblem({ ...closed, reason: 'not-cleared' })).toBe(
      'gate-closed 1: commercialUseCleared is false',
    );
    expect(formatLicenceProblem({ ...mixed, reason: 'symbols-not-cleared', count: 3 })).toBe(
      'gate-mixed 1: 3 symbol records have commercialUseCleared false',
    );
    expect(formatLicenceProblem({ ...open, reason: 'not-imported' })).toBe(
      'gate-open 1: enabled but not imported',
    );
    expect(formatLicenceProblem({ reason: 'no-enabled-set' })).toBe(
      'no symbol set is enabled in this profile',
    );
  });
});
