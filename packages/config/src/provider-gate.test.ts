import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  checkLoadedProviderGate,
  checkProviderGate,
  checkRepoProviderGate,
  parseProcessorRegister,
  readRepoFixtureMarkers,
  type GateInput,
} from './provider-gate';

// S-13 production gate: no LLM provider may be enabled in a release profile (staging,
// production) unless its processor register row is complete (privacy-requirements.md
// section 3, PRV-04) and, for a hosted provider, its fixtures were recorded from the real API.
// Runs in the CI test step through this file.

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

const register = (rows: string[]) =>
  [
    '# Privacy',
    '',
    '## 3. Processor register (PRV-04)',
    '',
    '| Processor | Provider ID | Purpose | Region | DPA/SCC | Endpoint hosts | Child data allowed |',
    '|---|---|---|---|---|---|---|',
    ...rows,
    '',
    '## 4. Logging rules',
    '',
    '| Not | The | Register |',
    '|---|---|---|',
    '| x | `openai` | y |',
  ].join('\n');

const SELF_HOSTED_ROW =
  '| Self-hosted model | `self-hosted` | AI processing | EU (own servers) | n/a | | Yes |';
const INCOMPLETE_OPENAI_ROW =
  '| OpenAI | `openai` | LLM fallback | Non-EU unless the DPA says otherwise (UNVERIFIED) | DPA and SCC needed | | Only with per-user opt-in |';
const COMPLETE_OPENAI_ROW =
  '| OpenAI | `openai` | LLM fallback | Non-EU (US) | Signed DPA and SCC, 2027-01-15 | | Only with per-user opt-in |';

/** The `_fixture` marker of a re-recorded, non-synthetic fixture file (test only). */
const RECORDED = { _fixture: { synthetic: false, recorded: true } };

const providers = (fallbacks: { id: string; enabled: boolean; region: string }[]) => ({
  selfHosted: { enabled: true, region: 'eu' },
  fallbacks,
});

const input = (
  registerRows: string[],
  production: unknown,
  fixtures: GateInput['fixtures'] = { openai: RECORDED, mistral: RECORDED, gemini: RECORDED },
): GateInput => ({
  profiles: { development: { release: false }, production: { release: true } },
  providerConfigs: {
    development: providers([{ id: 'openai', enabled: true, region: 'non-eu' }]),
    production,
  },
  register: register(registerRows),
  fixtures,
});

const problemsOf = (findings: { provider: string; problem: string }[], provider = 'openai') =>
  findings.filter((f) => f.provider === provider).map((f) => f.problem);

describe('processor register parsing', () => {
  it('reads the rows of section 3 only, with their provider IDs and endpoint hosts', () => {
    const rows = parseProcessorRegister(register([SELF_HOSTED_ROW, INCOMPLETE_OPENAI_ROW]));
    expect(rows).toEqual([
      {
        processor: 'Self-hosted model',
        providerIds: ['self-hosted'],
        region: 'EU (own servers)',
        dpaScc: 'n/a',
        hosts: [],
        cells: [
          'Self-hosted model',
          '`self-hosted`',
          'AI processing',
          'EU (own servers)',
          'n/a',
          '',
          'Yes',
        ],
      },
      {
        processor: 'OpenAI',
        providerIds: ['openai'],
        region: 'Non-EU unless the DPA says otherwise (UNVERIFIED)',
        dpaScc: 'DPA and SCC needed',
        hosts: [],
        cells: expect.any(Array) as unknown as string[],
      },
    ]);
  });

  it('reads several IDs and several hosts in one cell', () => {
    const rows = parseProcessorRegister(
      register([
        '| Several | `openai`, `gemini` | LLM | Non-EU | n/a | `eu.api.example`, `eu2.api.example:8443` | opt-in |',
      ]),
    );
    expect(rows[0]?.providerIds).toEqual(['openai', 'gemini']);
    expect(rows[0]?.hosts).toEqual(['eu.api.example', 'eu2.api.example:8443']);
  });

  it('throws when section 3 or a needed column is missing', () => {
    expect(() => parseProcessorRegister('# nothing')).toThrow(/processor register/);
    expect(() =>
      parseProcessorRegister(
        '## 3. Processor register\n\n| Processor | Region | DPA/SCC |\n|---|---|---|\n| a | b | c |',
      ),
    ).toThrow(/Provider ID/);
    expect(() =>
      parseProcessorRegister(
        '## 3. Processor register\n\n| Processor | Provider ID | Region | DPA/SCC |\n|---|---|---|---|\n| a | `openai` | b | c |',
      ),
    ).toThrow(/Endpoint hosts/);
  });
});

describe('provider gate', () => {
  it('passes for the current repo', async () => {
    expect(await checkRepoProviderGate(repoRoot)).toEqual([]);
  });

  it('fails for a production config with an adapter enabled and an incomplete row', () => {
    const findings = checkProviderGate(
      input(
        [SELF_HOSTED_ROW, INCOMPLETE_OPENAI_ROW],
        providers([{ id: 'openai', enabled: true, region: 'non-eu' }]),
      ),
    );
    expect(findings.every((f) => f.profile === 'production')).toBe(true);
    expect(problemsOf(findings)).toEqual([
      'processor register row: region is UNVERIFIED',
      'processor register row: DPA/SCC not signed with a date (YYYY-MM-DD)',
      'processor register row: says needed, pending or unverified',
    ]);
  });

  it('passes for a production config whose enabled adapter has a complete row', () => {
    expect(
      checkProviderGate(
        input(
          [SELF_HOSTED_ROW, COMPLETE_OPENAI_ROW],
          providers([{ id: 'openai', enabled: true, region: 'non-eu' }]),
        ),
      ),
    ).toEqual([]);
  });

  it('requires a date in a signed DPA/SCC cell', () => {
    const undated =
      '| OpenAI | `openai` | LLM fallback | Non-EU (US) | Signed DPA and SCC | | Only with per-user opt-in |';
    const findings = checkProviderGate(
      input(
        [SELF_HOSTED_ROW, undated],
        providers([{ id: 'openai', enabled: true, region: 'non-eu' }]),
      ),
    );
    expect(problemsOf(findings)).toEqual([
      'processor register row: DPA/SCC not signed with a date (YYYY-MM-DD)',
    ]);
  });

  it.each([
    [
      'Purpose',
      '| OpenAI | `openai` | LLM fallback, review NEEDED | Non-EU (US) | Signed DPA and SCC, 2027-01-15 | | opt-in |',
    ],
    [
      'Region',
      '| OpenAI | `openai` | LLM fallback | Non-EU (US), sub-processors Pending | Signed DPA and SCC, 2027-01-15 | | opt-in |',
    ],
    [
      'DPA/SCC',
      '| OpenAI | `openai` | LLM fallback | Non-EU (US) | Signed DPA 2027-01-15, SCC pending | | opt-in |',
    ],
    [
      'Child data',
      '| OpenAI | `openai` | LLM fallback | Non-EU (US) | Signed DPA and SCC, 2027-01-15 | | Unverified |',
    ],
  ])('rejects needed, pending or unverified in the %s cell, in any letter case', (_cell, row) => {
    const findings = checkProviderGate(
      input([SELF_HOSTED_ROW, row], providers([{ id: 'openai', enabled: true, region: 'non-eu' }])),
    );
    expect(problemsOf(findings)).toContain(
      'processor register row: says needed, pending or unverified',
    );
  });

  it('ignores disabled adapters and non-release profiles', () => {
    expect(
      checkProviderGate(
        input(
          [SELF_HOSTED_ROW, INCOMPLETE_OPENAI_ROW],
          providers([{ id: 'openai', enabled: false, region: 'non-eu' }]),
          {},
        ),
      ),
    ).toEqual([]);
  });

  it('fails when the enabled adapter has no row', () => {
    expect(
      checkProviderGate(
        input([SELF_HOSTED_ROW], providers([{ id: 'mistral', enabled: true, region: 'non-eu' }])),
      ),
    ).toEqual([
      { profile: 'production', provider: 'mistral', problem: 'no processor register row' },
    ]);
  });

  it('fails when the config says EU but the register row does not', () => {
    expect(
      checkProviderGate(
        input(
          [SELF_HOSTED_ROW, COMPLETE_OPENAI_ROW],
          providers([{ id: 'openai', enabled: true, region: 'eu' }]),
        ),
      ),
    ).toEqual([
      {
        profile: 'production',
        provider: 'openai',
        problem: 'config region is eu but the processor register row does not say EU',
      },
    ]);
  });

  it('fails when a release profile has no providers config or an unreadable one', () => {
    expect(checkProviderGate(input([SELF_HOSTED_ROW], undefined))).toEqual([
      { profile: 'production', provider: '-', problem: 'no providers config for this profile' },
    ]);
    expect(checkProviderGate(input([SELF_HOSTED_ROW], { fallbacks: 'x' }))).toEqual([
      { profile: 'production', provider: '-', problem: 'providers config is not readable' },
    ]);
  });

  it('fails when the enabled provider shares its row with another provider', () => {
    const shared =
      '| OpenAI, Gemini | `openai`, `gemini` | LLM fallback | Non-EU (US) | Signed DPA and SCC, 2027-01-15 | | opt-in |';
    expect(
      checkProviderGate(
        input(
          [SELF_HOSTED_ROW, shared],
          providers([{ id: 'openai', enabled: true, region: 'non-eu' }]),
        ),
      ),
    ).toEqual([
      {
        profile: 'production',
        provider: 'openai',
        problem: 'processor register row lists several providers; give each its own row',
      },
    ]);
  });

  it('fails when the enabled provider appears in more than one row', () => {
    expect(
      checkProviderGate(
        input(
          [SELF_HOSTED_ROW, COMPLETE_OPENAI_ROW, INCOMPLETE_OPENAI_ROW],
          providers([{ id: 'openai', enabled: true, region: 'non-eu' }]),
        ),
      ),
    ).toEqual([
      {
        profile: 'production',
        provider: 'openai',
        problem: 'provider is listed in more than one processor register row',
      },
    ]);
  });

  it('checks the API default config (providers.example.json) like a release profile', () => {
    const findings = checkProviderGate({
      ...input([SELF_HOSTED_ROW, INCOMPLETE_OPENAI_ROW], providers([])),
      defaultConfig: providers([{ id: 'openai', enabled: true, region: 'non-eu' }]),
    });
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((f) => f.profile === 'example (API default)')).toBe(true);
    expect(findings.every((f) => f.provider === 'openai')).toBe(true);
  });

  it('gives each LLM provider its own row in the real register, none with endpoint hosts yet', async () => {
    const markdown = await readFile(join(repoRoot, 'docs', 'privacy-requirements.md'), 'utf8');
    const rows = parseProcessorRegister(markdown).filter((r) => r.providerIds.length > 0);
    expect(rows.every((r) => r.providerIds.length === 1)).toBe(true);
    expect(rows.map((r) => r.providerIds[0]).sort()).toEqual(
      ['anthropic', 'gemini', 'mistral', 'openai', 'openrouter', 'self-hosted', 'xai'].sort(),
    );
    expect(rows.every((r) => r.hosts.length === 0)).toBe(true);
  });

  it('treats an enabled flag that is not exactly false as enabled', () => {
    const findings = checkProviderGate(
      input(
        [SELF_HOSTED_ROW],
        providers([{ id: 'gemini', enabled: 'yes' as never, region: 'non-eu' }]),
      ),
    );
    expect(findings).toEqual([
      { profile: 'production', provider: 'gemini', problem: 'no processor register row' },
    ]);
  });

  it('refuses an endpoint host cell that is not an exact host', () => {
    const row =
      '| OpenAI | `openai` | LLM fallback | Non-EU (US) | Signed DPA and SCC, 2027-01-15 | `https://eu.api.example/v1` | opt-in |';
    const findings = checkProviderGate(
      input([SELF_HOSTED_ROW, row], providers([{ id: 'openai', enabled: true, region: 'non-eu' }])),
    );
    expect(problemsOf(findings)).toEqual([
      'processor register row: an endpoint host is not an exact host (name or IP, optional port)',
    ]);
  });
});

describe('provider gate: recorded fixtures (S-13 review, MUST-FIX 3)', () => {
  const enabledOpenAi = providers([{ id: 'openai', enabled: true, region: 'non-eu' }]);

  it('fails for the current synthetic fixtures with the adapter enabled in a fixture config', async () => {
    const fixtures = await readRepoFixtureMarkers(repoRoot);
    const findings = checkProviderGate(
      input([SELF_HOSTED_ROW, COMPLETE_OPENAI_ROW], enabledOpenAi, fixtures),
    );
    expect(problemsOf(findings)).toEqual([
      'fixtures are synthetic or not recorded: re-record them against the real API first (S13-1)',
    ]);
  });

  it('keeps the real fixture files synthetic and not recorded', async () => {
    const fixtures = await readRepoFixtureMarkers(repoRoot);
    for (const id of ['openrouter', 'openai', 'gemini', 'anthropic', 'mistral']) {
      expect(fixtures[id]).toMatchObject({ _fixture: { synthetic: true, recorded: false } });
    }
  });

  it('passes for a test fixture marked recorded and non-synthetic with a complete row', () => {
    expect(
      checkProviderGate(
        input([SELF_HOSTED_ROW, COMPLETE_OPENAI_ROW], enabledOpenAi, {
          openai: RECORDED,
        }),
      ),
    ).toEqual([]);
  });

  it.each([
    ['missing', undefined],
    ['recorded but synthetic', { _fixture: { synthetic: true, recorded: true } }],
    ['not recorded', { _fixture: { synthetic: false, recorded: false } }],
    ['without a marker', {}],
    ['with a string flag', { _fixture: { synthetic: 'false', recorded: 'true' } }],
  ])('fails when the fixture file is %s', (_label, fixture) => {
    const findings = checkProviderGate(
      input([SELF_HOSTED_ROW, COMPLETE_OPENAI_ROW], enabledOpenAi, { openai: fixture }),
    );
    expect(problemsOf(findings)).toHaveLength(1);
  });

  it('does not ask self-hosted for hosted fixtures', () => {
    expect(checkProviderGate(input([SELF_HOSTED_ROW], providers([]), {}))).toEqual([]);
  });
});

describe('gate on a loaded config, with its clearance (S-13 review, MUST-FIX 1)', () => {
  const loaded = (rows: string[], config: unknown, fixtures: GateInput['fixtures'] = {}) =>
    checkLoadedProviderGate({ profile: 'loaded', config, register: register(rows), fixtures });

  it('clears an enabled fallback with a complete row and recorded fixtures', () => {
    const result = loaded(
      [SELF_HOSTED_ROW, COMPLETE_OPENAI_ROW],
      providers([{ id: 'openai', enabled: true, region: 'non-eu' }]),
      { openai: RECORDED },
    );
    expect(result.findings).toEqual([]);
    expect(result.clearance.cleared).toEqual(['openai']);
  });

  it('clears nothing that has a finding, and nothing disabled', () => {
    const result = loaded(
      [SELF_HOSTED_ROW, INCOMPLETE_OPENAI_ROW],
      providers([
        { id: 'openai', enabled: true, region: 'non-eu' },
        { id: 'gemini', enabled: false, region: 'non-eu' },
      ]),
      { openai: RECORDED, gemini: RECORDED },
    );
    expect(result.findings.length).toBeGreaterThan(0);
    expect(result.clearance.cleared).toEqual([]);
  });

  it('hands out the endpoint hosts of each single-provider row', () => {
    const rows = [
      '| Self-hosted model | `self-hosted` | AI processing | EU (own servers) | n/a | `llm.own-servers.example` | Yes |',
      '| OpenAI | `openai` | LLM fallback | Non-EU | DPA and SCC needed | `eu.api.example` | opt-in |',
    ];
    const result = loaded(rows, providers([]));
    expect(result.clearance.hosts).toEqual({
      'self-hosted': ['llm.own-servers.example'],
      openai: ['eu.api.example'],
    });
  });
});
