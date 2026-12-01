import { BlockList, isIP } from 'node:net';

// The self-hosted EU host rule of packages/llm (src/adapters/address.ts, S-13 review), copied
// because the compiled API cannot import that source (S05-11). The provider list shows
// self-hosted as EU only on a loopback or private host, or on a host written on its register
// row, like the router. self-hosted-host.test.ts holds this copy to the shared address table.

const LOCAL_V4 = new BlockList();
LOCAL_V4.addSubnet('127.0.0.0', 8, 'ipv4');
LOCAL_V4.addSubnet('10.0.0.0', 8, 'ipv4');
LOCAL_V4.addSubnet('172.16.0.0', 12, 'ipv4');
LOCAL_V4.addSubnet('192.168.0.0', 16, 'ipv4');
const LOCAL_V6 = new BlockList();
LOCAL_V6.addAddress('::1', 'ipv6');
LOCAL_V6.addSubnet('fc00::', 7, 'ipv6');
// BlockList matches IPv4-mapped IPv6 against IPv4 rules; those are never local here.
const IPV4_MAPPED = new BlockList();
IPV4_MAPPED.addSubnet('::ffff:0:0', 96, 'ipv6');

/** True for a loopback or private IP address; false for anything else, names included. */
export function isLocalAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 0 || ip.includes('%')) return false;
  try {
    if (version === 4) return LOCAL_V4.check(ip, 'ipv4');
    return !IPV4_MAPPED.check(ip, 'ipv6') && LOCAL_V6.check(ip, 'ipv6');
  } catch {
    return false;
  }
}

const unbracket = (hostname: string): string =>
  hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;

/** A loopback or private literal IP, `localhost`, or a single-label service name. */
export function isLocalHostName(hostname: string): boolean {
  const host = unbracket(hostname);
  if (isIP(host)) return isLocalAddress(host);
  return host === 'localhost' || (host !== '' && !host.includes('.'));
}

/** The region the self-hosted adapter takes for this base URL; non-EU when unreadable. */
export function selfHostedHostRegion(
  baseUrl: unknown,
  euHosts: readonly string[] = [],
): 'eu' | 'non-eu' {
  const url = typeof baseUrl === 'string' ? URL.parse(baseUrl) : null;
  if (!url) return 'non-eu';
  return euHosts.includes(url.host) || isLocalHostName(url.hostname) ? 'eu' : 'non-eu';
}
