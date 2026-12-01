// Sclera symbol set, Dutch bundle (S-06, PIC-01). A human downloads the bundle (a flat
// folder of PNGs named by the Dutch word) outside the repo; the import reads it from
// --source. Nothing is fetched and no Sclera image is committed (PIC-02). Development only:
// the licence is CC BY-NC 2.0 BE and commercialUseCleared stays false until a signed
// agreement exists (PIC-08), so the release gate (S-07) refuses the set.
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ConceptId } from '@picto/schema';
import type { ConceptListEntry } from '../../src/concepts.js';
import { importBundle, type ImportDeps } from '../../src/import.js';
import type {
  BundleSymbol,
  SymbolBundle,
  SymbolLicence,
  SymbolSetAdapter,
} from '../../src/types.js';

export const SCLERA_SET_ID = 'sclera';
/** Default version: the bundle downloaded on 2 Nov 2026 (config/symbol-sets.json). */
export const SCLERA_VERSION = 'nl-2026-11-02';
export const SCLERA_NAME = 'Sclera pictogrammen (NL)';
export const CONCEPT_MAP_PATH = join(import.meta.dirname, 'concept-map.json');

/**
 * Fixed here, never read from the bundle. Sclera asks for www.sclera.be as the source;
 * the PDF footer appends the licence (S16-6). Images may not be modified until the legal
 * check on the Sclera terms says so (CLAUDE.md section 10).
 */
export const SCLERA_LICENCE: SymbolLicence = {
  spdxOrName: 'CC-BY-NC-2.0-BE',
  attribution: 'Pictogrammen: Sclera vzw, www.sclera.be',
  sourceUrl: 'https://www.sclera.be/nl/picto/copyright',
  commercialUseCleared: false,
  modificationAllowed: false,
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const EXTENSION = /\.png$/i;

/**
 * Symbol ID from a Sclera file name: accents stripped, lower case, any run of other
 * characters to one hyphen, extension dropped. File names are set data, not user text.
 */
export function symbolIdForFile(file: string): string {
  return file
    .replace(EXTENSION, '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The Sclera word: file name without extension and without a trailing variant number. */
export function scleraName(file: string): string {
  return file.normalize('NFC').replace(EXTENSION, '').replace(/ \d+$/u, '').trim();
}

/**
 * nl-BE: concept label first (the routines pipeline names steps by keywords[0], W-11), then
 * its synonyms, then the Sclera name; de-duplicated case-insensitively. en: the concept label.
 */
export function keywordsFor(concept: ConceptListEntry, file: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const nl = concept.labels['nl-BE'];
  if (nl) {
    const seen = new Set<string>();
    out['nl-BE'] = [nl.label, ...nl.synonyms, scleraName(file)].filter((term) => {
      const key = term.normalize('NFC').toLocaleLowerCase('nl-BE');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  const en = concept.labels['en'];
  if (en) out['en'] = [en.label];
  return out;
}

class ScleraImportError extends Error {
  override name = 'ScleraImportError';
  constructor(message: string) {
    super(`sclera: ${message}`);
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads `{ concepts: { <conceptId>: <file name> } }` (boundary: symbol import). */
export async function readConceptMap(path = CONCEPT_MAP_PATH): Promise<Record<ConceptId, string>> {
  const raw: unknown = JSON.parse(await readFile(path, 'utf8'));
  const concepts = isObject(raw) ? raw['concepts'] : undefined;
  if (!isObject(concepts) || !Object.values(concepts).every((f) => typeof f === 'string')) {
    throw new ScleraImportError('concept map needs a concepts object of file names');
  }
  return Object.fromEntries(
    Object.entries(concepts).map(([id, file]) => [id, (file as string).normalize('NFC')]),
  );
}

// "rood" and "kruis rood" variants mean "not allowed"; never use them for a routine step.
const REFUSED_WORDS = new Set(['rood', 'kruis', 'groenrood']);
// "groen" and "leeg" variants are not the plain picture of the action; a step uses the plain one.
const VARIANT_WORDS = new Set(['groen', 'leeg']);

/** Problems in a concept map, in map order. Empty when the map is usable. */
export function conceptMapIssues(
  map: Record<string, string>,
  concepts: ConceptListEntry[],
): string[] {
  const known = new Set(concepts.filter((c) => !c.deprecated).map((c) => c.id));
  const usedBy = new Map<string, string>();
  const issues: string[] = [];
  for (const [conceptId, file] of Object.entries(map)) {
    const previous = usedBy.get(file);
    if (previous) issues.push(`${conceptId}: file ${file} is already used by ${previous}`);
    else usedBy.set(file, conceptId);
    if (!known.has(conceptId)) issues.push(`${conceptId}: not an MVP concept`);
    const words = scleraName(file).toLocaleLowerCase('nl-BE').split(/\s+/u);
    if (words.some((w) => REFUSED_WORDS.has(w))) {
      issues.push(`${conceptId}: ${file} is a "not allowed" picture`);
    }
    if (words.some((w) => VARIANT_WORDS.has(w))) {
      issues.push(`${conceptId}: ${file} is a green or empty variant`);
    }
    if (!EXTENSION.test(file)) issues.push(`${conceptId}: ${file} is not a PNG file`);
  }
  return issues;
}

const isPng = (bytes: Uint8Array) => PNG_SIGNATURE.every((b, i) => bytes[i] === b);

/**
 * Reads the mapped files of the bundle in `dir`. Fails on a missing directory, a mapped
 * file that is not in the bundle, a file that is not a PNG, or two files with one symbol ID.
 * Unmapped files in the bundle are not read.
 */
export async function readScleraBundle(
  dir: string,
  version: string,
  concepts: ConceptListEntry[],
  map: Record<string, string>,
): Promise<SymbolBundle> {
  const issues = conceptMapIssues(map, concepts);
  if (issues.length > 0) throw new ScleraImportError(`concept map: ${issues.join('; ')}`);
  const root = resolve(dir);
  if (!(await stat(root).catch(() => undefined))?.isDirectory()) {
    throw new ScleraImportError(`bundle directory not found: ${root}`);
  }
  // Exact (NFC) names from the listing, so the result does not depend on whether the file
  // system ignores case or normalises Unicode.
  const files = new Map((await readdir(root)).map((name) => [name.normalize('NFC'), name]));
  const byConcept = new Map(concepts.map((c) => [c.id, c]));
  const ids = new Map<string, string>();
  const symbols: BundleSymbol[] = [];
  for (const [conceptId, file] of Object.entries(map)) {
    const onDisk = files.get(file);
    if (!onDisk) throw new ScleraImportError(`file not found in bundle: ${file}`);
    const symbolId = symbolIdForFile(file);
    const other = ids.get(symbolId);
    if (other) throw new ScleraImportError(`symbol ID ${symbolId} collides: ${other} and ${file}`);
    ids.set(symbolId, file);
    const bytes = new Uint8Array(await readFile(join(root, onDisk)));
    if (!isPng(bytes)) throw new ScleraImportError(`${file} is not a PNG image`);
    const concept = byConcept.get(conceptId);
    if (!concept) throw new ScleraImportError(`${conceptId}: not an MVP concept`);
    symbols.push({
      symbolId,
      // Stored byte for byte: no recolouring, inverting or cropping.
      asset: { format: 'png', bytes },
      conceptIds: [conceptId],
      // Picked by an agent; a human review is open (docs/symbol-sets/sclera-concept-map.md).
      mappingReviewed: false,
      keywords: keywordsFor(concept, file),
      // White on black greyscale: black-and-white printing uses the asset itself (S18-2).
      tags: { category: concept.category, partOfDay: concept.partOfDay, colour: 'bw' },
    });
  }
  return {
    set: { setId: SCLERA_SET_ID, setVersion: version, name: SCLERA_NAME, licence: SCLERA_LICENCE },
    symbols,
  };
}

export function createScleraAdapter(
  deps: ImportDeps,
  options: { conceptMapPath?: string } = {},
): SymbolSetAdapter {
  return {
    setId: SCLERA_SET_ID,
    licence: SCLERA_LICENCE,
    async import(source, version) {
      if (!source.path) {
        throw new ScleraImportError(
          'no bundle in the repo: pass the directory of the downloaded Dutch bundle ' +
            '(--source for symbols:import, --symbol-source for render)',
        );
      }
      const map = await readConceptMap(options.conceptMapPath);
      const concepts = await deps.repo.listConcepts();
      return importBundle(await readScleraBundle(source.path, version, concepts, map), deps);
    },
  };
}
