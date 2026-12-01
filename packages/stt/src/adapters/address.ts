import { BlockList, isIP } from 'node:net';

// Which hosts the STT adapter may send audio to (S-27 review). A copy of the self-hosted rule
// in packages/llm/src/adapters/address.ts and the hostAllowed check of
// packages/llm/src/adapters/self-hosted.ts: packages/stt cannot depend on @picto/llm (no new
// dependencies, and its extensionless imports do not load under the API's NodeNext tests).
// address.test.ts holds this copy to packages/llm/src/adapters/address-classes.json.

// Loopback and private networks: 127.0.0.0/8, RFC 1918, ::1 and unique local fc00::/7.
// Everything else is refused, including link-local (169.254.169.254), unspecified, multicast
// and reserved addresses.
const LOCAL_ADDRESSES = new BlockList();
LOCAL_ADDRESSES.addSubnet('127.0.0.0', 8, 'ipv4');
LOCAL_ADDRESSES.addSubnet('10.0.0.0', 8, 'ipv4');
LOCAL_ADDRESSES.addSubnet('172.16.0.0', 12, 'ipv4');
LOCAL_ADDRESSES.addSubnet('192.168.0.0', 16, 'ipv4');
LOCAL_ADDRESSES.addAddress('::1', 'ipv6');
LOCAL_ADDRESSES.addSubnet('fc00::', 7, 'ipv6');
// BlockList matches IPv4-mapped IPv6 (::ffff:0:0/96) against IPv4 rules; those are refused.
const IPV4_MAPPED = new BlockList();
IPV4_MAPPED.addSubnet('::ffff:0:0', 96, 'ipv6');

/** True for a loopback or private IP address; false for anything else, names included. */
export function isLocalAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return LOCAL_ADDRESSES.check(ip, 'ipv4');
  if (version !== 6) return false;
  try {
    return !IPV4_MAPPED.check(ip, 'ipv6') && LOCAL_ADDRESSES.check(ip, 'ipv6');
  } catch {
    return false;
  }
}

export const unbracket = (hostname: string): string =>
  hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;

/**
 * A host that may count as local: a loopback or private literal IP, `localhost`, or a
 * single-label name (a container service name such as `stt`). Names are resolved again before
 * every call and every address must be local.
 */
export function isLocalHostName(hostname: string): boolean {
  const host = unbracket(hostname).toLowerCase();
  if (isIP(host)) return isLocalAddress(host);
  return host === 'localhost' || (host !== '' && !host.includes('.'));
}

export interface ResolvedAddress {
  address: string;
  family: number;
}

/** Every A and AAAA address of a host name. Injected in tests, so they never use real DNS. */
export type HostResolver = (hostname: string) => Promise<ResolvedAddress[]>;
