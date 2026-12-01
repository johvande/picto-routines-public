import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { MemoryAssetStore } from '../assets.js';
import { importBundle } from '../import.js';
import { MemorySymbolRepository, type SymbolRepository } from '../repository.js';
import { parseSymbolSetConfig } from '../symbol-sets-config.js';
import type { SymbolLicence } from '../types.js';
import { runLicenceCheck, type LicenceCheckDeps } from './licence-check-run.js';

// The release workflow relies on the exit code only, so these tests pin it.

const closed = { setId: 'run-closed', setVersion: '1' };
const open = { setId: 'run-open', setVersion: '1' };
const config = parseSymbolSetConfig({
  profiles: {
    dev: { release: false, enabledSets: [closed] },
    'release-closed': { release: true, enabledSets: [open, closed] },
    'release-open': { release: true, enabledSets: [open] },
  },
});

let repo: MemorySymbolRepository;

beforeAll(async () => {
  repo = new MemorySymbolRepository();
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
    reportDir: await mkdtemp(join(tmpdir(), 'run-')),
  };
  const licence = (commercialUseCleared: boolean): SymbolLicence => ({
    spdxOrName: 'LicenseRef-test',
    attribution: 'Test',
    commercialUseCleared,
  });
  for (const [set, cleared] of [
    [open, true],
    [closed, false],
  ] as const) {
    await importBundle(
      {
        set: { ...set, name: set.setId, licence: licence(cleared) },
        symbols: [
          {
            symbolId: 'a',
            asset: { format: 'svg', bytes: new TextEncoder().encode('<svg/>') },
            conceptIds: ['daily.get-up'],
            keywords: { 'nl-BE': ['opstaan'] },
            tags: { colour: 'colour' },
          },
        ],
      },
      deps,
    );
  }
});

function run(argv: string[], overrides: Partial<LicenceCheckDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  let closedRepo = false;
  const deps: LicenceCheckDeps = {
    argv,
    env: { PICTO_DATABASE_URL: 'postgres://unused' },
    loadConfig: () => Promise.resolve(config),
    openRepository: () => ({
      repo,
      close: () => {
        closedRepo = true;
        return Promise.resolve();
      },
    }),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    ...overrides,
  };
  return runLicenceCheck(deps).then((code) => ({ code, out, err, closedRepo }));
}

describe('runLicenceCheck exit code', () => {
  it('is 1 for a release profile with an uncleared set, naming the set', async () => {
    const result = await run(['--profile', 'release-closed']);
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('FAIL run-closed 1: commercialUseCleared is false');
    expect(result.closedRepo).toBe(true);
  });

  it('is 0 for a release profile whose sets are all cleared', async () => {
    const result = await run(['--profile', 'release-open']);
    expect(result.code).toBe(0);
    expect(result.err).toEqual([]);
  });

  it('is 0 for a non-release profile, with a warning', async () => {
    const result = await run([], { env: { PICTO_DATABASE_URL: 'x', PICTO_ENV: 'dev' } });
    expect(result.code).toBe(0);
    expect(result.out.join('\n')).toContain('warning (not a release profile) run-closed 1');
  });

  it('is 1 for an unknown profile, before opening the database', async () => {
    let opened = false;
    const result = await run(['--profile', 'nope'], {
      openRepository: () => {
        opened = true;
        return { repo, close: () => Promise.resolve() };
      },
    });
    expect(result.code).toBe(1);
    expect(opened).toBe(false);
  });

  it('is 1 for bad arguments and for a config that cannot be read', async () => {
    expect((await run(['--release'])).code).toBe(1);
    const broken = await run(['--profile', 'release-open'], {
      loadConfig: () => Promise.reject(new Error('cannot read')),
    });
    expect(broken.code).toBe(1);
  });

  it('is 1 without PICTO_DATABASE_URL', async () => {
    const result = await run(['--profile', 'release-open'], { env: {} });
    expect(result.code).toBe(1);
    expect(result.err.join('\n')).toContain('PICTO_DATABASE_URL is not set');
  });

  it('is 1 when the database fails, and still closes it', async () => {
    const failing = new Proxy(repo, {
      get: (target, prop) =>
        prop === 'findSet'
          ? () => Promise.reject(new Error('connection refused'))
          : Reflect.get(target, prop),
    }) as SymbolRepository;
    let closedRepo = false;
    const result = await run(['--profile', 'release-open'], {
      openRepository: () => ({
        repo: failing,
        close: () => {
          closedRepo = true;
          return Promise.resolve();
        },
      }),
    });
    expect(result.code).toBe(1);
    expect(closedRepo).toBe(true);
  });
});
