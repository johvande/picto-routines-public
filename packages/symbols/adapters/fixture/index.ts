// Fixture symbol set: generated CC0 placeholders, one per MVP concept, so retrieval,
// renderer and evals can be built before any licensed set is imported (symbol-set-spec
// section 6). Development only: commercialUseCleared stays false, so the release gate
// (S-07) refuses it in production builds.
import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { ConceptId, PartOfDay } from '@picto/schema';
import { importBundle, type ImportDeps } from '../../src/import.js';
import type { SymbolBundle, SymbolLicence, SymbolSetAdapter } from '../../src/types.js';

export const FIXTURE_SET_ID = 'fixture';
export const FIXTURE_VERSION = '1.2.0';
/** sourceChecksum() of the bundle for FIXTURE_VERSION. A test fails when the bundle changes. */
export const FIXTURE_BUNDLE_CHECKSUM =
  '534bcaa3ee7836d366f1fc5956c4e7c1703ecf603a757a173e32e6b115f8cae4';
export const BUNDLE_DIR = join(import.meta.dirname, 'bundle');

export const FIXTURE_LICENCE: SymbolLicence = {
  spdxOrName: 'CC0-1.0',
  attribution: 'Placeholder symbols generated for development (CC0 1.0)',
  commercialUseCleared: false,
  modificationAllowed: true,
};

export const symbolIdFor = (conceptId: ConceptId) => conceptId.replace('.', '--');

export const FIXTURE_NAME = 'Placeholder symbols for development';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === 'string');

class ManifestError extends Error {
  override name = 'ManifestError';
  constructor(message: string) {
    super(`fixture manifest: ${message}`);
  }
}

/** Shape check of one manifest entry. Field contents are validated by the import pipeline. */
function parseManifestSymbol(raw: unknown, index: number) {
  const where = `symbol ${index}`;
  if (!isObject(raw) || typeof raw['symbolId'] !== 'string' || typeof raw['file'] !== 'string') {
    throw new ManifestError(`${where} needs symbolId and file`);
  }
  const { conceptIds, keywords, tags } = raw;
  if (!isStrings(conceptIds)) throw new ManifestError(`${where} needs conceptIds`);
  if (!isObject(keywords) || !Object.values(keywords).every(isStrings)) {
    throw new ManifestError(`${where} needs keywords per locale`);
  }
  if (!isObject(tags) || typeof tags['category'] !== 'string' || !isStrings(tags['partOfDay'])) {
    throw new ManifestError(`${where} needs tags`);
  }
  return {
    symbolId: raw['symbolId'],
    file: raw['file'],
    conceptIds: conceptIds as ConceptId[],
    keywords: keywords as Record<string, string[]>,
    tags: {
      category: tags['category'],
      partOfDay: tags['partOfDay'] as PartOfDay[],
      colour: 'colour' as const,
    },
  };
}

/**
 * Reads the bundle from disk (boundary: symbol import). Set ID, name and licence are fixed
 * here, not taken from the manifest, so a bundle cannot claim to be cleared for production.
 */
export async function readFixtureBundle(dir: string, version: string): Promise<SymbolBundle> {
  const root = resolve(dir);
  const manifest: unknown = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));
  if (!isObject(manifest) || !Array.isArray(manifest['symbols'])) {
    throw new ManifestError('needs a symbols array');
  }
  if (manifest['setId'] !== FIXTURE_SET_ID) throw new ManifestError('not the fixture set');
  if (manifest['setVersion'] !== version) {
    throw new ManifestError(`requested version ${version}, bundle has another version`);
  }
  if (JSON.stringify(manifest['licence']) !== JSON.stringify(FIXTURE_LICENCE)) {
    throw new ManifestError('licence differs from the fixture licence');
  }
  const entries = manifest['symbols'].map(parseManifestSymbol);
  const symbols = await Promise.all(
    entries.map(async (s) => {
      const path = resolve(root, s.file);
      if (!path.startsWith(root + sep) || !path.endsWith('.svg')) {
        throw new ManifestError(`file of ${s.symbolId} is outside the bundle or not an SVG`);
      }
      return {
        symbolId: s.symbolId,
        asset: { format: 'svg' as const, bytes: new Uint8Array(await readFile(path)) },
        conceptIds: s.conceptIds,
        // Generated one-to-one from the concept list, so the mapping needs no human review.
        mappingReviewed: true,
        keywords: s.keywords,
        tags: s.tags,
      };
    }),
  );
  return {
    set: {
      setId: FIXTURE_SET_ID,
      setVersion: version,
      name: FIXTURE_NAME,
      licence: FIXTURE_LICENCE,
    },
    symbols,
  };
}

export function createFixtureAdapter(deps: ImportDeps): SymbolSetAdapter {
  return {
    setId: FIXTURE_SET_ID,
    async import(source, version) {
      return importBundle(await readFixtureBundle(source.path ?? BUNDLE_DIR, version), deps);
    },
  };
}
