import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Enabled symbol sets of one deployment profile, from config/symbol-sets.json. The
// licence gate in @picto/symbols reads the same file; the compiled API cannot import that
// TypeScript source package (open question S05-11), so this reads only what the credits
// page, the picker and the edit route's symbol check need. Validated here, at the boundary.

export interface EnabledSet {
  setId: string;
  setVersion: string;
}

/** Same depth from src/ and from dist/, so it works with tsx and with the build. */
export const SYMBOL_SETS_CONFIG_PATH = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  'config',
  'symbol-sets.json',
);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** One deployment profile: release profiles also need cleared licences (PIC-07, PIC-08). */
export interface SymbolSetProfile {
  release: boolean;
  enabledSets: EnabledSet[];
}

export function enabledSetsFor(json: unknown, profile: string): EnabledSet[] {
  return symbolSetProfileFor(json, profile).enabledSets;
}

export function symbolSetProfileFor(json: unknown, profile: string): SymbolSetProfile {
  const fail = (why: string): never => {
    throw new Error(`symbol-sets config: ${why}`);
  };
  if (!isObject(json) || !isObject(json['profiles'])) return fail('needs a profiles object');
  const profiles = json['profiles'];
  const entry = Object.hasOwn(profiles, profile) ? profiles[profile] : undefined;
  if (!isObject(entry)) return fail(`unknown profile ${profile}`);
  // Same rules as parseSymbolSetConfig in @picto/symbols (the licence gate).
  if (typeof entry['release'] !== 'boolean') {
    return fail(`profile ${profile}: release must be a boolean`);
  }
  const sets = entry['enabledSets'];
  if (!Array.isArray(sets)) return fail(`profile ${profile}: enabledSets must be an array`);
  const seen = new Set<string>();
  const enabledSets = sets.map((set, i) => {
    if (!isObject(set) || !isId(set['setId']) || !isId(set['setVersion'])) {
      return fail(`profile ${profile}: enabledSets[${i}] needs a setId and a setVersion`);
    }
    const key = JSON.stringify([set['setId'], set['setVersion']]);
    if (seen.has(key)) fail(`profile ${profile}: enabledSets[${i}] is listed twice`);
    seen.add(key);
    return { setId: set['setId'], setVersion: set['setVersion'] };
  });
  return { release: entry['release'], enabledSets };
}

export async function readSymbolSetProfile(
  profile: string,
  path = SYMBOL_SETS_CONFIG_PATH,
): Promise<SymbolSetProfile> {
  return symbolSetProfileFor(JSON.parse(await readFile(path, 'utf8')), profile);
}

export async function readEnabledSets(
  profile: string,
  path = SYMBOL_SETS_CONFIG_PATH,
): Promise<EnabledSet[]> {
  return (await readSymbolSetProfile(profile, path)).enabledSets;
}
