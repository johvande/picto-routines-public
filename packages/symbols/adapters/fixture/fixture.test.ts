import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MemoryAssetStore } from '../../src/assets.js';
import { readMvpConcepts } from '../../src/concepts.js';
import { MemorySymbolRepository } from '../../src/repository.js';
import { sourceChecksum } from '../../src/import.js';
import { checkLicences } from '../../src/licence-gate.js';
import { loadSymbolSetConfig, profileFor } from '../../src/symbol-sets-config.js';
import {
  BUNDLE_DIR,
  FIXTURE_BUNDLE_CHECKSUM,
  FIXTURE_SET_ID,
  FIXTURE_VERSION,
  createFixtureAdapter,
  readFixtureBundle,
} from './index.js';
import { generateBundleFiles, readBundleFiles } from './generate.js';

describe('fixture bundle', () => {
  it('matches the generator output (run pnpm --filter @picto/symbols fixture:generate)', async () => {
    const expected = await generateBundleFiles(await readMvpConcepts());
    expect(await readBundleFiles(BUNDLE_DIR)).toEqual(expected);
  });

  it('pins the bundle checksum to FIXTURE_VERSION (a changed bundle needs a new version)', async () => {
    const checksum = sourceChecksum(await readFixtureBundle(BUNDLE_DIR, FIXTURE_VERSION));
    expect(
      checksum,
      'bundle changed: bump FIXTURE_VERSION and set FIXTURE_BUNDLE_CHECKSUM to the new value',
    ).toBe(FIXTURE_BUNDLE_CHECKSUM);
  });

  it('has one placeholder symbol per MVP concept, at least 150', async () => {
    const concepts = await readMvpConcepts();
    const bundle = await readFixtureBundle(BUNDLE_DIR, FIXTURE_VERSION);
    expect(bundle.symbols.length).toBeGreaterThanOrEqual(150);
    expect(bundle.symbols.flatMap((s) => s.conceptIds ?? []).sort()).toEqual(
      concepts.map((c) => c.id).sort(),
    );
  });

  it('is CC0, generated in the repo, and never cleared for production', async () => {
    const { set } = await readFixtureBundle(BUNDLE_DIR, FIXTURE_VERSION);
    expect(set.setId).toBe(FIXTURE_SET_ID);
    expect(set.licence.spdxOrName).toBe('CC0-1.0');
    expect(set.licence.commercialUseCleared).toBe(false);
  });

  it('draws self-contained SVGs: no text, scripts or external references', async () => {
    const { symbols } = await readFixtureBundle(BUNDLE_DIR, FIXTURE_VERSION);
    for (const s of symbols) {
      const text = new TextDecoder().decode(s.asset.bytes);
      expect(text.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
      expect(text).toContain('<title>');
      expect(text).not.toMatch(/<text|<script|<image|href=|url\(/);
    }
  });

  it('draws a different picture for every concept', async () => {
    const { symbols } = await readFixtureBundle(BUNDLE_DIR, FIXTURE_VERSION);
    const bodies = symbols.map((s) =>
      new TextDecoder().decode(s.asset.bytes).replace(/<title>.*<\/title>/, ''),
    );
    expect(new Set(bodies).size).toBe(bodies.length);
  });
});

describe('readFixtureBundle with a tampered manifest', () => {
  async function bundleWith(edit: (manifest: Record<string, unknown>) => void) {
    const dir = await mkdtemp(join(tmpdir(), 'fixture-bundle-'));
    const manifest = JSON.parse(await readFile(join(BUNDLE_DIR, 'manifest.json'), 'utf8'));
    edit(manifest);
    await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
    await cp(join(BUNDLE_DIR, 'svg'), join(dir, 'svg'), { recursive: true });
    return dir;
  }

  it('refuses a manifest that claims another licence', async () => {
    const dir = await bundleWith((m) => {
      m['licence'] = { ...(m['licence'] as object), commercialUseCleared: true };
    });
    await expect(readFixtureBundle(dir, FIXTURE_VERSION)).rejects.toThrow(/licence/);
  });

  it('refuses a symbol file outside the bundle directory', async () => {
    const dir = await bundleWith((m) => {
      const symbols = m['symbols'] as Record<string, unknown>[];
      if (symbols[0]) symbols[0]['file'] = '../../etc/passwd';
    });
    await expect(readFixtureBundle(dir, FIXTURE_VERSION)).rejects.toThrow(/outside/);
  });

  it('refuses a manifest with a malformed symbol entry', async () => {
    const dir = await bundleWith((m) => {
      (m['symbols'] as unknown[]).push({ symbolId: 42 });
    });
    await expect(readFixtureBundle(dir, FIXTURE_VERSION)).rejects.toThrow(/manifest/);
  });
});

describe('fixture adapter', () => {
  const setup = async () => {
    const repo = new MemorySymbolRepository();
    await repo.upsertConcepts(await readMvpConcepts());
    const reportDir = await mkdtemp(join(tmpdir(), 'fixture-report-'));
    return { repo, assets: new MemoryAssetStore(), reportDir };
  };

  it('imports every placeholder symbol mapped to its concept', async () => {
    const deps = await setup();
    const report = await createFixtureAdapter(deps).import({}, FIXTURE_VERSION);
    expect(report.counts.stored).toBeGreaterThanOrEqual(150);
    expect(report.counts.unmapped).toBe(0);
    expect(report.counts.reviewedMappings).toBe(report.counts.mappings);
    expect(report.conceptsWithoutSymbols).toEqual({});
  });

  it('refuses a version that is not the bundle version', async () => {
    const deps = await setup();
    await expect(createFixtureAdapter(deps).import({}, '9.9.9')).rejects.toThrow(/version/);
  });
});

describe('licence gate on the fixture set (ADR-0082 point 2)', () => {
  const imported = async () => {
    const repo = new MemorySymbolRepository();
    await repo.upsertConcepts(await readMvpConcepts());
    const reportDir = await mkdtemp(join(tmpdir(), 'fixture-gate-'));
    await createFixtureAdapter({ repo, assets: new MemoryAssetStore(), reportDir }).import(
      {},
      FIXTURE_VERSION,
    );
    return repo;
  };
  const fixture = { setId: FIXTURE_SET_ID, setVersion: FIXTURE_VERSION };

  it('refuses the fixture set in a release profile', async () => {
    const result = await checkLicences(await imported(), { release: true, enabledSets: [fixture] });
    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([{ ...fixture, reason: 'not-cleared' }]);
  });

  // Development moved to another set in S-06; the test profile (CI) stays on the fixture set.
  it('lets the committed test profile use it, with a warning', async () => {
    const repo = await imported();
    const config = await loadSymbolSetConfig();
    for (const name of ['test']) {
      const profile = profileFor(config, name);
      expect(profile.enabledSets).toEqual([fixture]);
      expect(await checkLicences(repo, profile)).toEqual({
        ok: true,
        release: false,
        problems: [{ ...fixture, reason: 'not-cleared' }],
      });
    }
  });
});
