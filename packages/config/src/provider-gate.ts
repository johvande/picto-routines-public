// Provider production gate (S-13, PRV-04): an LLM provider may be enabled in a release
// profile (staging, production) only when its row in the processor register
// (docs/privacy-requirements.md section 3) is complete, and a hosted provider only when its
// fixtures were recorded from the real API (S-13 review). Release profiles are the ones with
// `release: true` in config/symbol-sets.json; each has its own config/providers.<profile>.json.
// config/providers.example.json is checked the same way while the API falls back to it (S13-8).
// Each provider needs exactly one row of its own, so one signed DPA cannot clear another.
// A row is complete when it lists the provider in the Provider ID column, its Region does not
// say UNVERIFIED, its DPA/SCC cell is `n/a` or starts with `Signed` and holds a date
// (YYYY-MM-DD), and no cell says needed, pending or unverified (any letter case). A provider
// configured as `eu` also needs a Region that starts with `EU`. The Endpoint hosts column
// lists, in backticks, the exact hosts a provider's base URL may use besides the adapter
// default. Runs in the CI test step (provider-gate.test.ts), as `pnpm providers:gate`, and
// (as `checkLoadedProviderGate`) on the config a process actually loads. The API keeps a copy
// it runs at boot (apps/api/src/modules/llm/provider-gate.ts, S05-11);
// provider-gate.agreement.test.ts holds the two to the same answers.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface RegisterRow {
  processor: string;
  providerIds: string[];
  region: string;
  dpaScc: string;
  /** Exact endpoint hosts from the Endpoint hosts column, as written. */
  hosts: string[];
  /** Every cell of the row, for the needed, pending or unverified check. */
  cells: string[];
}

export interface GateFinding {
  profile: string;
  /** Provider ID, or `-` for a problem with the profile's config itself. */
  provider: string;
  problem: string;
}

/** Parsed `exchanges.json` per hosted provider ID; a missing entry counts as not recorded. */
export type FixtureMarkers = Record<string, unknown>;

export interface GateInput {
  /** Profiles from config/symbol-sets.json. */
  profiles: Record<string, { release: boolean }>;
  /** Parsed config/providers.<profile>.json per profile; undefined when the file is missing. */
  providerConfigs: Record<string, unknown>;
  /**
   * config/providers.example.json: the API falls back to it when PICTO_LLM_PROVIDERS_CONFIG
   * is unset (S13-8), so it is held to the release rules too.
   */
  defaultConfig?: unknown;
  /** The privacy requirements markdown. */
  register: string;
  /** packages/llm/src/adapters/fixtures/<id>/exchanges.json per hosted provider. */
  fixtures: FixtureMarkers;
}

/** What the gate cleared for one config; packages/llm takes it as ProviderGateClearance. */
export interface GateClearance {
  /** Enabled hosted fallbacks without any finding. */
  cleared: string[];
  /** Exact endpoint hosts per provider, from rows that list a single provider. */
  hosts: Record<string, string[]>;
}

const DEFAULT_PROFILE = 'example (API default)';
export const HOSTED_PROVIDER_IDS = [
  'openrouter',
  'openai',
  'gemini',
  'anthropic',
  'mistral',
  'xai',
];

const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

const backticked = (cell: string): string[] =>
  [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');

/** Rows of the section 3 table. Throws when the section or a needed column is missing. */
export function parseProcessorRegister(markdown: string): RegisterRow[] {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+3\.\s/.test(l));
  if (start === -1) throw new Error('processor register: section 3 not found');
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  const section = lines.slice(start + 1, end === -1 ? undefined : end);
  const table = section.filter((l) => l.trim().startsWith('|'));
  const [header, , ...body] = table;
  if (!header) throw new Error('processor register: no table in section 3');

  const columns = cells(header);
  const column = (name: string) => {
    const index = columns.indexOf(name);
    if (index === -1) throw new Error(`processor register: no "${name}" column`);
    return index;
  };
  const at = {
    processor: column('Processor'),
    ids: column('Provider ID'),
    region: column('Region'),
    dpaScc: column('DPA/SCC'),
    hosts: column('Endpoint hosts'),
  };
  return body.map((line) => {
    const row = cells(line);
    return {
      processor: row[at.processor] ?? '',
      providerIds: backticked(row[at.ids] ?? ''),
      region: row[at.region] ?? '',
      dpaScc: row[at.dpaScc] ?? '',
      hosts: backticked(row[at.hosts] ?? ''),
      cells: row,
    };
  });
}

/** A host name or IP with an optional port, lower case, nothing else (the URL `host` form). */
const EXACT_HOST = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::[0-9]{1,5})?$/;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/;
const OPEN_WORDS = /needed|pending|unverified/i;

/** Problems that keep this row from allowing the provider in a release profile. */
function rowProblems(row: RegisterRow | undefined, configRegion: 'eu' | 'non-eu'): string[] {
  if (!row) return ['no processor register row'];
  const problems: string[] = [];
  if (row.region === '' || /unverified/i.test(row.region)) {
    problems.push('processor register row: region is UNVERIFIED');
  }
  const signed = /^Signed\b/.test(row.dpaScc) && ISO_DATE.test(row.dpaScc);
  if (!/^n\/a$/i.test(row.dpaScc) && !signed) {
    problems.push('processor register row: DPA/SCC not signed with a date (YYYY-MM-DD)');
  }
  if (row.cells.some((c) => OPEN_WORDS.test(c))) {
    problems.push('processor register row: says needed, pending or unverified');
  }
  if (configRegion === 'eu' && !/^EU\b/.test(row.region)) {
    problems.push('config region is eu but the processor register row does not say EU');
  }
  if (!row.hosts.every((h) => EXACT_HOST.test(h))) {
    problems.push(
      'processor register row: an endpoint host is not an exact host (name or IP, optional port)',
    );
  }
  return problems;
}

/** A hosted provider may be enabled only with fixtures recorded from the real API (S13-1). */
function fixtureProblems(id: string, fixtures: FixtureMarkers): string[] {
  if (!HOSTED_PROVIDER_IDS.includes(id)) return [];
  const file = fixtures[id];
  const marker = isObj(file) && isObj(file._fixture) ? file._fixture : undefined;
  if (marker?.recorded === true && marker.synthetic === false) return [];
  return [
    'fixtures are synthetic or not recorded: re-record them against the real API first (S13-1)',
  ];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

interface Enabled {
  id: string;
  region: 'eu' | 'non-eu';
}

/** Enabled providers of one config, or undefined when the shape is unreadable. */
function enabledProviders(config: unknown): Enabled[] | undefined {
  if (!isObj(config) || !isObj(config.selfHosted) || !Array.isArray(config.fallbacks)) {
    return undefined;
  }
  const entries: unknown[] = [{ ...config.selfHosted, id: 'self-hosted' }, ...config.fallbacks];
  const enabled: Enabled[] = [];
  for (const entry of entries) {
    if (!isObj(entry) || typeof entry.id !== 'string') return undefined;
    // Fail closed: anything but an explicit false counts as enabled, and anything but an
    // explicit non-eu is held to the EU rule.
    if (entry.enabled === false) continue;
    enabled.push({ id: entry.id, region: entry.region === 'non-eu' ? 'non-eu' : 'eu' });
  }
  return enabled;
}

/** One row per provider, so signing one DPA can never clear another provider. */
function findRow(rows: RegisterRow[], id: string): RegisterRow | string | undefined {
  const matches = rows.filter((r) => r.providerIds.includes(id));
  if (matches.length > 1) return 'provider is listed in more than one processor register row';
  const [row] = matches;
  if (row && row.providerIds.length > 1) {
    return 'processor register row lists several providers; give each its own row';
  }
  return row;
}

/** Endpoint hosts per provider, from rows of one provider with only exact hosts. */
function registerHosts(rows: RegisterRow[]): Record<string, string[]> {
  const hosts: Record<string, string[]> = {};
  for (const row of rows) {
    const [id] = row.providerIds;
    if (row.providerIds.length !== 1 || id === undefined || row.hosts.length === 0) continue;
    if (rows.filter((r) => r.providerIds.includes(id)).length !== 1) continue;
    if (row.hosts.every((h) => EXACT_HOST.test(h))) hosts[id] = [...row.hosts];
  }
  return hosts;
}

function checkConfig(
  profile: string,
  config: unknown,
  rows: RegisterRow[],
  fixtures: FixtureMarkers,
): { findings: GateFinding[]; cleared: string[] } {
  if (config === undefined) {
    return {
      findings: [{ profile, provider: '-', problem: 'no providers config for this profile' }],
      cleared: [],
    };
  }
  const enabled = enabledProviders(config);
  if (!enabled) {
    return {
      findings: [{ profile, provider: '-', problem: 'providers config is not readable' }],
      cleared: [],
    };
  }
  const findings: GateFinding[] = [];
  const cleared: string[] = [];
  for (const { id, region } of enabled) {
    const row = findRow(rows, id);
    const problems = [
      ...(typeof row === 'string' ? [row] : rowProblems(row, region)),
      ...fixtureProblems(id, fixtures),
    ];
    for (const problem of problems) findings.push({ profile, provider: id, problem });
    if (problems.length === 0 && id !== 'self-hosted') cleared.push(id);
  }
  return { findings, cleared };
}

export interface LoadedGateInput {
  /** A label for findings, for example the config file name. Never a value from the file. */
  profile: string;
  /** The parsed providers config the process loaded. */
  config: unknown;
  register: string;
  fixtures: FixtureMarkers;
}

/**
 * The gate on the config a process actually loads, with release rules whatever the profile.
 * `clearance` goes to createLlmRouter and createProvidersFromConfig in packages/llm.
 */
export function checkLoadedProviderGate(input: LoadedGateInput): {
  findings: GateFinding[];
  clearance: GateClearance;
} {
  const rows = parseProcessorRegister(input.register);
  const { findings, cleared } = checkConfig(input.profile, input.config, rows, input.fixtures);
  return { findings, clearance: { cleared, hosts: registerHosts(rows) } };
}

export function checkProviderGate(input: GateInput): GateFinding[] {
  const rows = parseProcessorRegister(input.register);
  const checked: [string, unknown][] = Object.entries(input.profiles)
    .filter(([, { release }]) => release)
    .map(([profile]) => [profile, input.providerConfigs[profile]]);
  if (input.defaultConfig !== undefined) checked.push([DEFAULT_PROFILE, input.defaultConfig]);
  return checked.flatMap(
    ([profile, config]) => checkConfig(profile, config, rows, input.fixtures).findings,
  );
}

/** The fixture files of the hosted adapters that exist, parsed. */
export async function readRepoFixtureMarkers(repoRoot: string): Promise<FixtureMarkers> {
  const markers: FixtureMarkers = {};
  for (const id of HOSTED_PROVIDER_IDS) {
    const path = join(
      repoRoot,
      'packages',
      'llm',
      'src',
      'adapters',
      'fixtures',
      id,
      'exchanges.json',
    );
    if (existsSync(path)) markers[id] = JSON.parse(await readFile(path, 'utf8')) as unknown;
  }
  return markers;
}

/** The gate over the repo files: config/symbol-sets.json, config/providers.*.json, the register. */
export async function checkRepoProviderGate(repoRoot: string): Promise<GateFinding[]> {
  const readJson = async (path: string): Promise<unknown> =>
    JSON.parse(await readFile(path, 'utf8')) as unknown;
  const sets = await readJson(join(repoRoot, 'config', 'symbol-sets.json'));
  const rawProfiles = isObj(sets) && isObj(sets.profiles) ? sets.profiles : {};
  const profiles: GateInput['profiles'] = {};
  const providerConfigs: GateInput['providerConfigs'] = {};
  for (const [name, value] of Object.entries(rawProfiles)) {
    // Fail closed: a profile is a release profile unless it says release: false.
    const release = !(isObj(value) && value.release === false);
    profiles[name] = { release };
    const path = join(repoRoot, 'config', `providers.${name}.json`);
    if (release && existsSync(path)) providerConfigs[name] = await readJson(path);
  }
  const defaultConfig = await readJson(join(repoRoot, 'config', 'providers.example.json'));
  const register = await readFile(join(repoRoot, 'docs', 'privacy-requirements.md'), 'utf8');
  const fixtures = await readRepoFixtureMarkers(repoRoot);
  return checkProviderGate({ profiles, providerConfigs, defaultConfig, register, fixtures });
}
