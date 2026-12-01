import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { selfHostedHostRegion } from './self-hosted-host.js';

// The LLM providers of the router config (config/providers.example.json, packages/llm), as
// the privacy settings screen lists them (S-21): ID, region and whether it is switched on,
// self-hosted first, then the fallbacks in routing order. The compiled API cannot import the
// packages/llm source (open question S05-11), so this reads only these fields, with the same
// rules as parseProvidersConfig. Validated here, at the boundary. The region shown is the
// router's effective region (S-13, S21-9), from the same adapter regions file.

/** Same list as PROVIDER_IDS in packages/llm. */
export const PROVIDER_IDS = [
  'self-hosted',
  'openrouter',
  'openai',
  'gemini',
  'anthropic',
  'mistral',
  'xai',
] as const;

export interface ProviderListEntry {
  id: (typeof PROVIDER_IDS)[number];
  region: 'eu' | 'non-eu';
  enabled: boolean;
}

/** Same depth from src/ and from dist/, so it works with tsx and with the build. */
export const PROVIDERS_CONFIG_PATH = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  'config',
  'providers.example.json',
);

/** Deployment profiles with a providers file of their own (S13-8). */
const PROFILE_PROVIDERS_FILES = new Set(['staging', 'production']);

/**
 * The providers config for a deployment profile (PICTO_ENV, S13-8): PICTO_LLM_PROVIDERS_CONFIG
 * when set, else `config/providers.<profile>.json` for staging and production, else the example.
 */
export function selectProviders(profile: string, explicitPath: string | undefined): string {
  if (explicitPath !== undefined) return explicitPath;
  if (!PROFILE_PROVIDERS_FILES.has(profile)) return PROVIDERS_CONFIG_PATH;
  return join(dirname(PROVIDERS_CONFIG_PATH), `providers.${profile}.json`);
}

/**
 * Region each adapter declares (packages/llm/src/adapters/regions.json). The adapters read the
 * same file, so the list and the router share one source of truth (S21-9).
 */
export const ADAPTER_REGIONS_PATH = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  '..',
  '..',
  'packages',
  'llm',
  'src',
  'adapters',
  'regions.json',
);

type Region = ProviderListEntry['region'];
export type AdapterRegions = Record<ProviderListEntry['id'], Region>;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function adapterRegionsFrom(json: unknown): AdapterRegions {
  if (!isObject(json)) throw new Error('adapter regions: must be an object');
  const regions: Partial<AdapterRegions> = {};
  for (const id of PROVIDER_IDS) {
    const region = json[id];
    if (region !== 'eu' && region !== 'non-eu') {
      throw new Error(`adapter regions: ${id} must be eu or non-eu`);
    }
    regions[id] = region;
  }
  return regions as AdapterRegions;
}

export function readAdapterRegions(path = ADAPTER_REGIONS_PATH): AdapterRegions {
  return adapterRegionsFrom(JSON.parse(readFileSync(path, 'utf8')));
}

/** The router's rule (effectiveRegion in packages/llm): config or adapter non-EU wins. */
const stricter = (config: Region, adapter: Region): Region =>
  config === 'non-eu' || adapter === 'non-eu' ? 'non-eu' : 'eu';

/**
 * The providers as the router sees them: the region is the stricter of config and adapter
 * (S21-9), so the screen never shows "EU" for a provider the router treats as non-EU.
 */
export function providerListFrom(
  json: unknown,
  adapterRegions: AdapterRegions = readAdapterRegions(),
  options: {
    /** Hosts on the self-hosted register row (the gate's `hosts['self-hosted']`). */
    selfHostedEuHosts?: readonly string[];
  } = {},
): ProviderListEntry[] {
  const fail = (why: string): never => {
    throw new Error(`providers config: ${why}`);
  };
  const entry = (raw: unknown, id: unknown, path: string): ProviderListEntry => {
    if (!isObject(raw)) return fail(`${path} must be an object`);
    const known = PROVIDER_IDS.find((p) => p === id);
    if (!known) return fail(`${path}.id is not a known provider`);
    if (typeof raw['enabled'] !== 'boolean') return fail(`${path}.enabled must be true or false`);
    const region = raw['region'];
    if (region !== 'eu' && region !== 'non-eu') return fail(`${path}.region must be eu or non-eu`);
    return { id: known, region: stricter(region, adapterRegions[known]), enabled: raw['enabled'] };
  };

  if (!isObject(json)) return fail('must be an object');
  const fallbacks = json['fallbacks'];
  if (!Array.isArray(fallbacks)) return fail('fallbacks must be an array');
  const self = entry(json['selfHosted'], 'self-hosted', 'selfHosted');
  // Like the self-hosted adapter (S-13 review): EU only on a loopback or private host, or a
  // host on its register row. A missing or unreadable base URL shows non-EU (fail closed).
  const selfRaw = json['selfHosted'] as Record<string, unknown>;
  const hostRegion = selfHostedHostRegion(selfRaw['baseUrl'], options.selfHostedEuHosts);
  const list = [{ ...self, region: stricter(self.region, hostRegion) }];
  fallbacks.forEach((raw: unknown, i) => {
    const id = isObject(raw) ? raw['id'] : undefined;
    if (id === 'self-hosted') fail(`fallbacks[${i}] cannot be self-hosted`);
    const listed = entry(raw, id, `fallbacks[${i}]`);
    if (list.some((p) => p.id === listed.id)) fail(`fallbacks[${i}] is listed twice`);
    list.push(listed);
  });
  return list;
}

export async function readProviderList(
  path = PROVIDERS_CONFIG_PATH,
  regionsPath = ADAPTER_REGIONS_PATH,
): Promise<ProviderListEntry[]> {
  const regions = adapterRegionsFrom(JSON.parse(await readFile(regionsPath, 'utf8')));
  return providerListFrom(JSON.parse(await readFile(path, 'utf8')), regions);
}
