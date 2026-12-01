// The provider gate of packages/config (src/provider-gate.ts, S-13), copied because the
// compiled API cannot import that source (S05-11). The API runs it at boot on the providers
// config it loads and refuses to start on any finding (S-13 review, MUST-FIX 1). Same rules:
// one complete register row per enabled provider (Region not UNVERIFIED, DPA/SCC `n/a` or
// `Signed` with a YYYY-MM-DD date, no cell saying needed, pending or unverified, EU region when
// the config says eu, exact endpoint hosts) and recorded, non-synthetic fixtures for an enabled
// hosted provider. packages/config/src/provider-gate.agreement.test.ts holds the two copies
// to the same findings and clearance.

export interface GateFinding {
  profile: string;
  provider: string;
  problem: string;
}

/** What the gate cleared; packages/llm takes it as ProviderGateClearance (S-12 wires it). */
export interface GateClearance {
  cleared: string[];
  hosts: Record<string, string[]>;
}

interface RegisterRow {
  providerIds: string[];
  region: string;
  dpaScc: string;
  hosts: string[];
  cells: string[];
}

export const HOSTED_PROVIDER_IDS = [
  'openrouter',
  'openai',
  'gemini',
  'anthropic',
  'mistral',
  'xai',
];

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

const backticked = (cell: string): string[] =>
  [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '');

function parseRegister(markdown: string): RegisterRow[] {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+3\.\s/.test(l));
  if (start === -1) throw new Error('processor register: section 3 not found');
  const end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  const table = lines
    .slice(start + 1, end === -1 ? undefined : end)
    .filter((l) => l.trim().startsWith('|'));
  const [header, , ...body] = table;
  if (!header) throw new Error('processor register: no table in section 3');
  const columns = cellsOf(header);
  const column = (name: string) => {
    const index = columns.indexOf(name);
    if (index === -1) throw new Error(`processor register: no "${name}" column`);
    return index;
  };
  const at = {
    ids: column('Provider ID'),
    region: column('Region'),
    dpaScc: column('DPA/SCC'),
    hosts: column('Endpoint hosts'),
  };
  return body.map((line) => {
    const row = cellsOf(line);
    return {
      providerIds: backticked(row[at.ids] ?? ''),
      region: row[at.region] ?? '',
      dpaScc: row[at.dpaScc] ?? '',
      hosts: backticked(row[at.hosts] ?? ''),
      cells: row,
    };
  });
}

const EXACT_HOST = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::[0-9]{1,5})?$/;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/;
const OPEN_WORDS = /needed|pending|unverified/i;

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

function fixtureProblems(id: string, fixtures: Record<string, unknown>): string[] {
  if (!HOSTED_PROVIDER_IDS.includes(id)) return [];
  const file = fixtures[id];
  const marker = isObj(file) && isObj(file['_fixture']) ? file['_fixture'] : undefined;
  if (marker?.['recorded'] === true && marker['synthetic'] === false) return [];
  return [
    'fixtures are synthetic or not recorded: re-record them against the real API first (S13-1)',
  ];
}

function enabledProviders(config: unknown): { id: string; region: 'eu' | 'non-eu' }[] | undefined {
  if (!isObj(config) || !isObj(config['selfHosted']) || !Array.isArray(config['fallbacks'])) {
    return undefined;
  }
  const entries: unknown[] = [
    { ...config['selfHosted'], id: 'self-hosted' },
    ...(config['fallbacks'] as unknown[]),
  ];
  const enabled: { id: string; region: 'eu' | 'non-eu' }[] = [];
  for (const entry of entries) {
    if (!isObj(entry) || typeof entry['id'] !== 'string') return undefined;
    if (entry['enabled'] === false) continue;
    enabled.push({ id: entry['id'], region: entry['region'] === 'non-eu' ? 'non-eu' : 'eu' });
  }
  return enabled;
}

function findRow(rows: RegisterRow[], id: string): RegisterRow | string | undefined {
  const matches = rows.filter((r) => r.providerIds.includes(id));
  if (matches.length > 1) return 'provider is listed in more than one processor register row';
  const [row] = matches;
  if (row && row.providerIds.length > 1) {
    return 'processor register row lists several providers; give each its own row';
  }
  return row;
}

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

/** The gate on one loaded config, with release rules whatever the profile. */
export function checkLoadedProviderGate(input: {
  profile: string;
  config: unknown;
  register: string;
  fixtures: Record<string, unknown>;
}): { findings: GateFinding[]; clearance: GateClearance } {
  const { profile } = input;
  const rows = parseRegister(input.register);
  const hosts = registerHosts(rows);
  if (input.config === undefined) {
    const problem = 'no providers config for this profile';
    return { findings: [{ profile, provider: '-', problem }], clearance: { cleared: [], hosts } };
  }
  const enabled = enabledProviders(input.config);
  if (!enabled) {
    const problem = 'providers config is not readable';
    return { findings: [{ profile, provider: '-', problem }], clearance: { cleared: [], hosts } };
  }
  const findings: GateFinding[] = [];
  const cleared: string[] = [];
  for (const { id, region } of enabled) {
    const row = findRow(rows, id);
    const problems = [
      ...(typeof row === 'string' ? [row] : rowProblems(row, region)),
      ...fixtureProblems(id, input.fixtures),
    ];
    for (const problem of problems) findings.push({ profile, provider: id, problem });
    if (problems.length === 0 && id !== 'self-hosted') cleared.push(id);
  }
  return { findings, clearance: { cleared, hosts } };
}
