import { describe, expect, it } from 'vitest';
// The shared table of the LLM adapters, test-only (packages/stt cannot depend on @picto/llm).
import table from '../../../llm/src/adapters/address-classes.json';
import { isLocalAddress, isLocalHostName } from './address.js';

// The STT copy of the self-hosted host rule agrees with the shared table (S-27 review): only
// loopback and private addresses count as local.

const cases = table.cases as { address: string; class: string }[];
const LOCAL = ['loopback', 'private'];

describe('STT local-address rule (shared table)', () => {
  it.each(cases)('$address counts as local only when loopback or private', (c) => {
    expect(isLocalAddress(c.address)).toBe(LOCAL.includes(c.class));
  });

  it.each([
    ['127.0.0.1', true],
    ['[::1]', true],
    ['10.0.0.5', true],
    ['localhost', true],
    ['LOCALHOST', true],
    ['stt', true],
    ['api.openai.com', false],
    ['8.8.8.8', false],
    ['[::ffff:127.0.0.1]', false],
    ['169.254.169.254', false],
    ['', false],
  ])('%s is a local host name: %s', (host, expected) => {
    expect(isLocalHostName(host)).toBe(expected);
  });
});
