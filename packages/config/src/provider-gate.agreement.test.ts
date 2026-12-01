import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// The API keeps a copy of the gate that it runs at boot (S05-11: the compiled API cannot
// import this package). Test-only import, like packages/llm/src/provider-list.integration.test.ts.
import { checkLoadedProviderGate as apiGate } from '../../../apps/api/src/modules/llm/provider-gate.js';
import { checkLoadedProviderGate, readRepoFixtureMarkers } from './provider-gate';

// S-13 review: both copies of the gate give the same findings and the same clearance.

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

const register = (rows: string[]) =>
  [
    '## 3. Processor register (PRV-04)',
    '',
    '| Processor | Provider ID | Purpose | Region | DPA/SCC | Endpoint hosts | Child data allowed |',
    '|---|---|---|---|---|---|---|',
    ...rows,
    '',
    '## 4. Next',
  ].join('\n');

const SELF = '| Self | `self-hosted` | AI | EU (own servers) | n/a | | Yes |';
const SELF_LISTED =
  '| Self | `self-hosted` | AI | EU (own servers) | n/a | `llm.own.example` | Yes |';
const OPENAI_OK =
  '| OpenAI | `openai` | LLM | Non-EU (US) | Signed DPA and SCC, 2027-01-15 | | opt-in |';
const OPENAI_HOST =
  '| OpenAI | `openai` | LLM | Non-EU (US) | Signed DPA and SCC, 2027-01-15 | `eu.api.example:8443` | opt-in |';
const OPENAI_OPEN =
  '| OpenAI | `openai` | LLM | Non-EU unless the DPA says otherwise (UNVERIFIED) | DPA and SCC needed | | opt-in |';
const OPENAI_UNDATED = '| OpenAI | `openai` | LLM | Non-EU (US) | Signed DPA and SCC | | opt-in |';
const OPENAI_PENDING =
  '| OpenAI | `openai` | LLM | Non-EU (US) | Signed DPA and SCC, 2027-01-15 | | Pending |';
const OPENAI_BAD_HOST =
  '| OpenAI | `openai` | LLM | Non-EU (US) | Signed DPA and SCC, 2027-01-15 | `https://x.example/v1` | opt-in |';
const SHARED =
  '| Two | `openai`, `gemini` | LLM | Non-EU (US) | Signed DPA and SCC, 2027-01-15 | | opt-in |';

const RECORDED = { _fixture: { synthetic: false, recorded: true } };
const config = (fallbacks: unknown[], selfHosted: unknown = { enabled: true, region: 'eu' }) => ({
  selfHosted,
  fallbacks,
});
const openai = (enabled: unknown, region = 'non-eu') => ({ id: 'openai', enabled, region });

const CASES: [string, string[], unknown, Record<string, unknown>][] = [
  [
    'complete row, recorded fixtures',
    [SELF, OPENAI_OK],
    config([openai(true)]),
    { openai: RECORDED },
  ],
  ['complete row, no fixtures', [SELF, OPENAI_OK], config([openai(true)]), {}],
  ['open row', [SELF, OPENAI_OPEN], config([openai(true)]), { openai: RECORDED }],
  ['undated DPA', [SELF, OPENAI_UNDATED], config([openai(true)]), { openai: RECORDED }],
  ['pending in a cell', [SELF, OPENAI_PENDING], config([openai(true)]), { openai: RECORDED }],
  ['bad host cell', [SELF, OPENAI_BAD_HOST], config([openai(true)]), { openai: RECORDED }],
  ['listed hosts', [SELF_LISTED, OPENAI_HOST], config([openai(true)]), { openai: RECORDED }],
  ['shared row', [SELF, SHARED], config([openai(true)]), { openai: RECORDED }],
  ['two rows', [SELF, OPENAI_OK, OPENAI_OPEN], config([openai(true)]), { openai: RECORDED }],
  ['no row', [SELF], config([openai(true)]), { openai: RECORDED }],
  ['config eu, row non-eu', [SELF, OPENAI_OK], config([openai(true, 'eu')]), { openai: RECORDED }],
  ['enabled not exactly false', [SELF], config([openai('yes')]), {}],
  ['disabled', [SELF, OPENAI_OPEN], config([openai(false)]), {}],
  ['self-hosted without a row', [OPENAI_OK], config([]), {}],
  ['unreadable config', [SELF], { fallbacks: 'x' }, {}],
  ['missing config', [SELF], undefined, {}],
];

describe('the API copy of the provider gate agrees with packages/config', () => {
  it.each(CASES)('%s', (_label, rows, cfg, fixtures) => {
    const input = { profile: 'loaded config', config: cfg, register: register(rows), fixtures };
    expect(apiGate(input)).toEqual(checkLoadedProviderGate(input));
  });

  it('on the real register, the example config and the real fixtures', async () => {
    const input = {
      profile: 'loaded config',
      config: JSON.parse(
        await readFile(join(repoRoot, 'config', 'providers.example.json'), 'utf8'),
      ) as unknown,
      register: await readFile(join(repoRoot, 'docs', 'privacy-requirements.md'), 'utf8'),
      fixtures: await readRepoFixtureMarkers(repoRoot),
    };
    const ours = checkLoadedProviderGate(input);
    expect(ours.findings).toEqual([]);
    expect(apiGate(input)).toEqual(ours);
  });
});
