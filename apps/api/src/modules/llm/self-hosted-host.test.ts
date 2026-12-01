import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isLocalAddress, isLocalHostName } from './self-hosted-host.js';

// The API copy of the self-hosted EU host rule (packages/llm/src/adapters/address.ts) is held
// to the same shared address table (S-13 review).

const table = JSON.parse(
  readFileSync(
    new URL('../../../../../packages/llm/src/adapters/address-classes.json', import.meta.url),
    'utf8',
  ),
) as { cases: { address: string; class: string }[] };

describe('self-hosted host rule (API copy)', () => {
  it.each(table.cases)('$address counts as local only when loopback or private', (c) => {
    expect(isLocalAddress(c.address)).toBe(c.class === 'loopback' || c.class === 'private');
  });

  it.each([
    ['127.0.0.1', true],
    ['[::1]', true],
    ['10.0.0.5', true],
    ['localhost', true],
    ['ollama', true],
    ['api.openai.com', false],
    ['self-hosted-llm.invalid', false],
    ['8.8.8.8', false],
    ['[::ffff:127.0.0.1]', false],
    ['169.254.169.254', false],
    ['', false],
  ])('%s is local: %s', (host, expected) => {
    expect(isLocalHostName(host)).toBe(expected);
  });
});
