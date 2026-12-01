import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  checkLoadedProviderGate,
  HOSTED_PROVIDER_IDS,
  type GateClearance,
  type GateFinding,
} from './provider-gate.js';
import {
  ADAPTER_REGIONS_PATH,
  PROVIDERS_CONFIG_PATH,
  adapterRegionsFrom,
  providerListFrom,
  type ProviderListEntry,
} from './provider-list.js';

// Loads the LLM providers config at boot (S-13 review, MUST-FIX 1): the file named by
// PICTO_LLM_PROVIDERS_CONFIG, or config/providers.example.json. It is read once, its provider
// list validated, and the provider gate run on that same JSON against the processor register
// and the adapter fixture markers. Any finding stops the server. Messages carry provider IDs
// and fixed problem text only, never values from the file. Like regions.json, the register and
// the fixture files are read by path at runtime; a deployment ships them (S13-10).

const REPO_ROOT = join(import.meta.dirname, '..', '..', '..', '..', '..');

export const PRIVACY_REGISTER_PATH = join(REPO_ROOT, 'docs', 'privacy-requirements.md');
export const LLM_FIXTURES_DIR = join(REPO_ROOT, 'packages', 'llm', 'src', 'adapters', 'fixtures');

/** The loaded providers config failed the provider gate; the API must not start. */
export class ProvidersGateError extends Error {
  readonly findings: GateFinding[];

  constructor(findings: GateFinding[]) {
    super(
      `LLM providers config refused by the provider gate (docs/privacy-requirements.md section 3): ${findings
        .map((f) => `${f.provider}: ${f.problem}`)
        .join('; ')}`,
    );
    this.name = 'ProvidersGateError';
    this.findings = findings;
  }
}

export interface LoadedProviders {
  /** For the privacy settings screen (S-21). */
  providers: ProviderListEntry[];
  /** The gate's result for createLlmRouter and createProvidersFromConfig (S-12 wires them). */
  clearance: GateClearance;
}

export interface LoadProvidersPaths {
  registerPath?: string;
  fixturesDir?: string;
  regionsPath?: string;
}

async function readFixtureMarkers(dir: string): Promise<Record<string, unknown>> {
  const markers: Record<string, unknown> = {};
  for (const id of HOSTED_PROVIDER_IDS) {
    const path = join(dir, id, 'exchanges.json');
    if (!existsSync(path)) continue;
    try {
      markers[id] = JSON.parse(await readFile(path, 'utf8')) as unknown;
    } catch {
      // An unreadable fixture file counts as not recorded (fail closed).
    }
  }
  return markers;
}

export async function loadProviders(
  path: string = PROVIDERS_CONFIG_PATH,
  paths: LoadProvidersPaths = {},
): Promise<LoadedProviders> {
  // No cause on these errors: JSON.parse quotes the text around the error, which could be a
  // pasted key.
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    throw new Error('providers config: file cannot be read');
  }
  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    throw new Error('providers config: not valid JSON');
  }
  const regions = adapterRegionsFrom(
    JSON.parse(await readFile(paths.regionsPath ?? ADAPTER_REGIONS_PATH, 'utf8')),
  );
  // Validates IDs first, so findings below name known provider IDs only.
  providerListFrom(json, regions);
  const { findings, clearance } = checkLoadedProviderGate({
    profile: 'loaded config',
    config: json,
    register: await readFile(paths.registerPath ?? PRIVACY_REGISTER_PATH, 'utf8'),
    fixtures: await readFixtureMarkers(paths.fixturesDir ?? LLM_FIXTURES_DIR),
  });
  if (findings.length > 0) throw new ProvidersGateError(findings);
  const providers = providerListFrom(json, regions, {
    selfHostedEuHosts: clearance.hosts['self-hosted'] ?? [],
  });
  return { providers, clearance };
}
