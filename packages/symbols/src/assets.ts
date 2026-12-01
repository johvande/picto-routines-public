import { createHash } from 'node:crypto';

// Symbol assets go to the public symbol bucket (BE-05). Keys are
// `<setId>/<setVersion>/<symbolId>.<ext>`; files are immutable per version (PIC-02).

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export class AssetConflictError extends Error {
  override name = 'AssetConflictError';
  constructor(readonly key: string) {
    super(`Asset ${key} already exists with different content`);
  }
}

export interface AssetStore {
  /**
   * Writes the object unless an object with the same SHA-256 exists. Never overwrites
   * different content: throws AssetConflictError.
   */
  put(key: string, body: Uint8Array, contentType: string): Promise<'written' | 'unchanged'>;
  /** SHA-256 of the stored object, or undefined when it does not exist. */
  sha256(key: string): Promise<string | undefined>;
}

/** In-memory fake for tests. */
export class MemoryAssetStore implements AssetStore {
  readonly objects = new Map<string, { body: Uint8Array; sha256: string; contentType: string }>();
  writes = 0;

  async put(key: string, body: Uint8Array, contentType: string) {
    const sha256 = sha256Hex(body);
    const existing = this.objects.get(key);
    if (existing) {
      if (existing.sha256 !== sha256) throw new AssetConflictError(key);
      return 'unchanged' as const;
    }
    this.objects.set(key, { body, sha256, contentType });
    this.writes += 1;
    return 'written' as const;
  }

  async sha256(key: string) {
    return this.objects.get(key)?.sha256;
  }
}
