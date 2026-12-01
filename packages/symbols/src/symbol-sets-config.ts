import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Which symbol sets each deployment profile enables (config/symbol-sets.json, PIC-07,
// ADR-0082 point 4). Validated here, at the boundary; the licence gate and the credits
// page trust the result.

export interface EnabledSet {
  setId: string;
  setVersion: string;
}

export interface SymbolSetProfile {
  /** Release profiles go through the licence gate and must not ship uncleared sets. */
  release: boolean;
  enabledSets: EnabledSet[];
}

export type SymbolSetConfig = Readonly<Record<string, SymbolSetProfile>>;

export const SYMBOL_SETS_CONFIG_PATH = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'config',
  'symbol-sets.json',
);

export class SymbolSetConfigError extends Error {
  override name = 'SymbolSetConfigError';
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

function parseProfile(name: string, raw: unknown): SymbolSetProfile {
  const fail = (why: string): never => {
    throw new SymbolSetConfigError(`symbol-sets config: profile ${name}: ${why}`);
  };
  if (!isObject(raw)) return fail('not an object');
  if (typeof raw['release'] !== 'boolean') return fail('release must be a boolean');
  const sets = raw['enabledSets'];
  if (!Array.isArray(sets)) return fail('enabledSets must be an array');
  const seen = new Set<string>();
  const enabledSets = sets.map((set, i): EnabledSet => {
    if (!isObject(set) || !isId(set['setId']) || !isId(set['setVersion'])) {
      return fail(`enabledSets[${i}] needs a setId and a setVersion`);
    }
    const key = JSON.stringify([set['setId'], set['setVersion']]);
    if (seen.has(key)) fail(`enabledSets[${i}] is listed twice`);
    seen.add(key);
    return { setId: set['setId'], setVersion: set['setVersion'] };
  });
  return { release: raw['release'], enabledSets };
}

export function parseSymbolSetConfig(json: unknown): SymbolSetConfig {
  if (!isObject(json) || !isObject(json['profiles'])) {
    throw new SymbolSetConfigError('symbol-sets config: needs a profiles object');
  }
  const profiles: Record<string, SymbolSetProfile> = {};
  for (const [name, raw] of Object.entries(json['profiles'])) {
    profiles[name] = parseProfile(name, raw);
  }
  return profiles;
}

export async function loadSymbolSetConfig(
  path = SYMBOL_SETS_CONFIG_PATH,
): Promise<SymbolSetConfig> {
  let json: unknown;
  try {
    json = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    throw new SymbolSetConfigError(
      `symbol-sets config: cannot read ${path}: ${error instanceof Error ? error.name : 'error'}`,
    );
  }
  return parseSymbolSetConfig(json);
}

export function profileFor(config: SymbolSetConfig, name: string): SymbolSetProfile {
  const profile = Object.hasOwn(config, name) ? config[name] : undefined;
  if (!profile) {
    throw new SymbolSetConfigError(
      `symbol-sets config: unknown profile ${name}; known: ${Object.keys(config).join(', ')}`,
    );
  }
  return profile;
}
