import type { ProviderId } from '../types.js';

// The public endpoint of each hosted adapter (S-13). A hosted adapter sends only to its own
// default host, or to a host written exactly on its row of the processor register
// (docs/privacy-requirements.md section 3, Endpoint hosts column). Config load and adapter
// creation both apply this rule (S-13 review, MUST-FIX 2).

export type HostedId = Exclude<ProviderId, 'self-hosted'>;

export const HOSTED_BASE_URLS: Readonly<Record<HostedId, string>> = {
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com',
  mistral: 'https://api.mistral.ai/v1',
  xai: 'https://api.x.ai/v1',
};

/** True when `url` uses the adapter's default host or a host on its own register row. */
export function isAllowedHostedHost(
  id: HostedId,
  url: URL,
  registerHosts: readonly string[] = [],
): boolean {
  return url.host === new URL(HOSTED_BASE_URLS[id]).host || registerHosts.includes(url.host);
}
