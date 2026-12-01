import { BlockList, isIP } from 'node:net';

// IP address classes for the LLM adapters (S-13 review). Hosted adapters send only to
// public addresses; the self-hosted adapter counts as EU only on loopback or private ones.
// The S-09 embedder in packages/retrieval keeps its own copy of the local rule; both are
// held to address-classes.json by address.test.ts.

export type AddressClass =
  | 'loopback'
  | 'private'
  | 'link-local'
  | 'unspecified'
  | 'multicast'
  | 'reserved'
  | 'ipv4-mapped'
  | 'ipv4-compatible'
  | 'public'
  | 'invalid';

const v4 = (...subnets: [string, number][]) => {
  const list = new BlockList();
  for (const [net, prefix] of subnets) list.addSubnet(net, prefix, 'ipv4');
  return list;
};
const v6 = (...subnets: [string, number][]) => {
  const list = new BlockList();
  for (const [net, prefix] of subnets) list.addSubnet(net, prefix, 'ipv6');
  return list;
};

// Checked in this order; the first match wins.
const V4_CLASSES: [AddressClass, BlockList][] = [
  ['unspecified', v4(['0.0.0.0', 8])],
  ['loopback', v4(['127.0.0.0', 8])],
  ['private', v4(['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16])],
  ['link-local', v4(['169.254.0.0', 16])],
  ['multicast', v4(['224.0.0.0', 4])],
  // Shared address space, benchmarking, and the old class E range with broadcast.
  ['reserved', v4(['100.64.0.0', 10], ['198.18.0.0', 15], ['240.0.0.0', 4])],
];
// BlockList matches IPv4-mapped IPv6 against IPv4 rules, so mapped addresses go first.
const V6_CLASSES: [AddressClass, BlockList][] = [
  ['ipv4-mapped', v6(['::ffff:0:0', 96])],
  ['unspecified', v6(['::', 128])],
  ['loopback', v6(['::1', 128])],
  ['ipv4-compatible', v6(['::', 96])],
  ['private', v6(['fc00::', 7])],
  ['link-local', v6(['fe80::', 10])],
  ['multicast', v6(['ff00::', 8])],
];

/** The class of an IP address; `invalid` for anything that is not a plain IP (names included). */
export function classifyAddress(ip: string): AddressClass {
  const version = isIP(ip);
  if (version === 0 || ip.includes('%')) return 'invalid';
  const type = version === 4 ? 'ipv4' : 'ipv6';
  try {
    for (const [cls, list] of version === 4 ? V4_CLASSES : V6_CLASSES) {
      if (list.check(ip, type)) return cls;
    }
  } catch {
    return 'invalid';
  }
  return 'public';
}

/** Hosted adapters connect only to public addresses. */
export const isHostedAddressAllowed = (ip: string): boolean => classifyAddress(ip) === 'public';

/** Loopback or private: the only addresses a self-hosted server may have to count as EU. */
export const isLocalAddress = (ip: string): boolean => {
  const cls = classifyAddress(ip);
  return cls === 'loopback' || cls === 'private';
};

export const unbracket = (hostname: string): string =>
  hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;

/**
 * A host the self-hosted adapter may treat as local: a loopback or private literal IP,
 * `localhost`, or a single-label name (a container service name such as `ollama`). Names are
 * resolved again on every call and every address must be local (same rule as S09-2).
 */
export function isLocalHostName(hostname: string): boolean {
  const host = unbracket(hostname);
  if (isIP(host)) return isLocalAddress(host);
  return host === 'localhost' || (host !== '' && !host.includes('.'));
}

export interface ResolvedAddress {
  address: string;
  family: number;
}

/** Every A and AAAA address of a host name. Injected in tests, so they never use real DNS. */
export type HostResolver = (hostname: string) => Promise<ResolvedAddress[]>;
