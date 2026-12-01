// Test helper: the symbol set enabled in the `test` profile of config/symbol-sets.json
// (the S-05 placeholder set), imported into memory through the adapter registry. No set
// is named here (set-neutrality test); the profile says which one to use.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { Routine, Step, SymbolMetadataRecord } from '@picto/schema';
import {
  MemoryAssetStore,
  MemorySymbolRepository,
  createSymbolLibrary,
  loadSymbolSetConfig,
  profileFor,
  readMvpConcepts,
  type SetSymbolRef,
  type SymbolLibrary,
} from '@picto/symbols';
import { adapterFor } from '@picto/symbols/adapters';
import type { RenderAssets } from '../render/assets.js';
import { pngChunk } from '../render/greyscale.js';

export interface TestLibrary {
  repo: MemorySymbolRepository;
  symbols: SymbolLibrary;
  assets: RenderAssets;
  set: { setId: string; setVersion: string };
  /** Ref of the enabled set's symbol for a concept. Throws when the set has none. */
  symbolFor(conceptId: string): SetSymbolRef;
  /** Points every set and photo step at the enabled set by concept; unresolved stays unresolved. */
  rebind(routine: Routine): Routine;
  /** Photos the asset reader serves, by photo ID. */
  photos: Map<string, Uint8Array>;
}

/** Deterministic RGB PNG standing in for a parent photo (from the S-14 spike). */
export function testPhotoPng(seed: number, size = 120): Uint8Array {
  const centre = size / 2;
  const radius = size / 4 + (seed % 5) * 3;
  const fill = [(seed * 71) % 200, (seed * 113) % 200, (seed * 151) % 200] as const;
  const row = 1 + size * 3;
  const raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) {
    raw[y * row] = 0;
    for (let x = 0; x < size; x++) {
      const inside = Math.hypot(x - centre, y - centre) < radius;
      const px = y * row + 1 + x * 3;
      raw[px] = inside ? fill[0] : 235;
      raw[px + 1] = inside ? fill[1] : 235;
      raw[px + 2] = inside ? fill[2] : 235;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const ASSET_PREFIX = 'symbols/';

async function build(profile: string, source?: string): Promise<TestLibrary> {
  const config = await loadSymbolSetConfig();
  const [set] = profileFor(config, profile).enabledSets;
  if (!set) throw new Error(`profile ${profile} enables no symbol set`);
  const repo = new MemorySymbolRepository();
  await repo.upsertConcepts(await readMvpConcepts());
  const store = new MemoryAssetStore();
  // The import writes a report file; nothing here needs it, so the folder goes right away.
  const reportDir = await mkdtemp(join(tmpdir(), 'renderer-test-import-'));
  try {
    await adapterFor(set.setId, { repo, assets: store, reportDir }).import(
      source === undefined ? {} : { path: source },
      set.setVersion,
    );
  } finally {
    await rm(reportDir, { recursive: true, force: true });
  }
  const records = await repo.listSymbols(set.setId, set.setVersion);
  const byConcept = new Map<string, SymbolMetadataRecord>();
  for (const record of records) {
    for (const conceptId of record.conceptIds) {
      if (!byConcept.has(conceptId)) byConcept.set(conceptId, record);
    }
  }
  const photos = new Map<string, Uint8Array>();
  const symbolFor = (conceptId: string): SetSymbolRef => {
    const record = byConcept.get(conceptId);
    if (!record) throw new Error(`no test symbol for ${conceptId}`);
    return { setId: record.setId, setVersion: record.setVersion, symbolId: record.symbolId };
  };
  const rebindStep = (step: Step): Step =>
    step.symbol.kind === 'unresolved'
      ? step
      : { ...step, symbol: { kind: 'set', ...symbolFor(step.conceptId) } };
  return {
    repo,
    symbols: createSymbolLibrary(repo),
    set,
    photos,
    symbolFor,
    rebind: (routine) => ({
      ...routine,
      steps: routine.steps.map(rebindStep) as Routine['steps'],
    }),
    assets: {
      async symbolAsset(path) {
        const key = path.startsWith(ASSET_PREFIX) ? path.slice(ASSET_PREFIX.length) : path;
        const object = store.objects.get(key);
        if (!object) throw new Error(`no asset at ${path}`);
        return object.body;
      },
      async photo(photoId) {
        const bytes = photos.get(photoId);
        if (!bytes) throw new Error(`no photo ${photoId}`);
        return { format: 'png', bytes };
      },
    },
  };
}

/**
 * A fresh library per call: tests may add sets or photos without affecting each other.
 * `pnpm render` uses the `development` profile; nothing else outside tests may use this.
 * `source` is the local bundle directory for a set with no bundle in the repo.
 */
export function loadTestLibrary(profile = 'test', source?: string): Promise<TestLibrary> {
  return build(profile, source);
}
