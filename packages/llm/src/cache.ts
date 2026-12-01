import { createHash } from 'node:crypto';
import type { ProviderId } from './types.js';

// Harness cache (LLM-07, llm-harness-spec section 6). The key is a SHA-256 over the
// NFC-normalised input, locale, `<promptId>@<semver>`, provider, configured model ID, its
// thinking setting (QA1-3), the configured seed, the output budget, the owning account and
// a digest of any other prompt context (the stage 1 vocabulary). Entries that left the EU are never stored (PRV-04).
// Entries belong to one account: purging the account deletes them, and a write from a call
// that started before the purge is dropped, so a purged account never has content here.
// In memory only (S-12): lost on restart, and single-instance only: purge and epochs are
// per process, so it must not serve several API instances without a shared store
// (S12-5). Entries expire after maxAgeMs. Entries hold
// validated stage output (labels derived from the parent's text), never audio. Nothing in
// this file logs.

export interface CacheKeyParts {
  /** Owner of the entry. Hashed into the key, so accounts never share an entry. */
  accountId: string;
  input: string;
  locale: string;
  promptRef: string;
  provider: ProviderId;
  /** Configured model ID (RoutedResponse.modelId). */
  model: string;
  /** Configured seed (ProvidersConfig.seed, LLM-07); it can change between deployments. */
  seed: number;
  /** Output token budget sent with the request (`maxTokens`). */
  maxTokens: number;
  /** The target's thinking setting (RouteTarget.thinking, QA1-3); absent when not configured. */
  thinking?: boolean;
  /** Digest of other prompt context, for example the concept vocabulary. */
  contextDigest: string;
}

export interface CachedEntry {
  /** The validated stage output. */
  value: unknown;
  provider: ProviderId;
  modelId: string;
  /** Any attempt that produced this value left the EU (PRV-04). `set` drops such entries. */
  leftEu: boolean;
}

export interface ParseCache {
  get(key: string): CachedEntry | undefined;
  /**
   * Stores an entry for the account. `epoch` is `epoch(accountId)` read when the call
   * started; a stale epoch (the account was purged since) drops the write.
   */
  set(accountId: string, key: string, entry: CachedEntry, epoch: number): void;
  epoch(accountId: string): number;
  /** Deletes every entry of the account (account deletion and inactivity purge, PRV-05). */
  purgeAccount(accountId: string): void;
  size(): number;
}

const KEY_VERSION = 'picto-llm-cache-v1';

export function cacheKey(parts: CacheKeyParts): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        KEY_VERSION,
        parts.accountId,
        parts.input.normalize('NFC'),
        parts.locale,
        parts.promptRef,
        parts.provider,
        parts.model,
        parts.seed,
        parts.maxTokens,
        parts.contextDigest,
        parts.thinking ?? null,
      ]),
    )
    .digest('hex');
}

/** Claude's default bounds (open question S12-5). */
export const DEFAULT_CACHE_MAX_ENTRIES = 10_000;
/**
 * Entries expire after this time, so stage output derived from a routine the parent has
 * since deleted does not stay in memory for long (LLM-07: cache follows routine retention).
 */
export const DEFAULT_CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;

export function createInMemoryParseCache(
  options: { maxEntries?: number; maxAgeMs?: number; now?: () => number } = {},
): ParseCache {
  const maxEntries = options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES;
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_CACHE_MAX_AGE_MS;
  const now = options.now ?? (() => Date.now());
  // Insertion order is age order, so the first key is the oldest.
  const entries = new Map<string, { owner: string; storedAt: number; entry: CachedEntry }>();
  const byAccount = new Map<string, Set<string>>();
  const epochs = new Map<string, number>();

  const remove = (key: string) => {
    const found = entries.get(key);
    if (!found) return;
    entries.delete(key);
    const keys = byAccount.get(found.owner);
    keys?.delete(key);
    if (keys?.size === 0) byAccount.delete(found.owner);
  };

  return {
    get(key) {
      const found = entries.get(key);
      if (!found) return undefined;
      if (now() - found.storedAt > maxAgeMs) {
        remove(key);
        return undefined;
      }
      return structuredClone(found.entry);
    },
    set(accountId, key, entry, epoch) {
      if (entry.leftEu || epoch !== (epochs.get(accountId) ?? 0)) return;
      remove(key);
      entries.set(key, { owner: accountId, storedAt: now(), entry: structuredClone(entry) });
      let keys = byAccount.get(accountId);
      if (!keys) byAccount.set(accountId, (keys = new Set()));
      keys.add(key);
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next();
        if (oldest.done) break;
        remove(oldest.value);
      }
    },
    epoch: (accountId) => epochs.get(accountId) ?? 0,
    purgeAccount(accountId) {
      epochs.set(accountId, (epochs.get(accountId) ?? 0) + 1);
      for (const key of byAccount.get(accountId) ?? []) entries.delete(key);
      byAccount.delete(accountId);
    },
    size: () => entries.size,
  };
}
