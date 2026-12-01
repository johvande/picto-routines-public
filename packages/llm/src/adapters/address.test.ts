import { describe, expect, it } from 'vitest';
// The S-09 embedder keeps its own copy of the local-address rule (packages/retrieval cannot
// be a dependency of this package). It is held to the same table here, test-only.
import { createSelfHostedEmbedder } from '../../../retrieval/src/embeddings/self-hosted.js';
import table from './address-classes.json' with { type: 'json' };
import {
  classifyAddress,
  isHostedAddressAllowed,
  isLocalAddress,
  isLocalHostName,
  type AddressClass,
} from './address.js';

// One table of address classes for every copy of the rule (S-13 review, MUST-FIX 2).

const cases = table.cases as { address: string; class: AddressClass }[];
const LOCAL: AddressClass[] = ['loopback', 'private'];

describe('address classes (shared table)', () => {
  it.each(cases)('$address is $class', ({ address, class: expected }) => {
    expect(classifyAddress(address)).toBe(expected);
  });

  it.each(cases)('hosted adapters send to $address only when it is public', (c) => {
    expect(isHostedAddressAllowed(c.address)).toBe(c.class === 'public');
  });

  it.each(cases)('$address counts as local only when loopback or private', (c) => {
    expect(isLocalAddress(c.address)).toBe(LOCAL.includes(c.class));
  });

  it('treats an address with a zone ID as invalid', () => {
    expect(classifyAddress('fe80::1%eth0')).toBe('invalid');
  });
});

describe('local host names (self-hosted EU rule)', () => {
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

describe('the S-09 embedder agrees with the table', () => {
  const ipCases = cases.filter((c) => c.class !== 'invalid');

  it.each(ipCases)('embedder with a name resolving to $address', async (c) => {
    let sent = 0;
    const embedder = createSelfHostedEmbedder({
      baseUrl: 'http://embeddings:8080',
      model: 'm',
      resolve: async () => [{ address: c.address, family: c.address.includes(':') ? 6 : 4 }],
      transport: async () => {
        sent++;
        return {
          status: 200,
          json: async () => ({ data: [{ index: 0, embedding: [1] }] }),
          discard: async () => undefined,
        };
      },
    });
    const outcome = await embedder.embed(['x']).then(
      () => 'sent',
      (e: unknown) => (e as { code?: string }).code,
    );
    if (LOCAL.includes(c.class)) {
      expect(outcome).toBe('sent');
      expect(sent).toBe(1);
    } else {
      expect(outcome).toBe('endpoint-refused');
      expect(sent).toBe(0);
    }
  });
});
