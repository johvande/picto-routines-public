import type { AudioStore } from '../pipeline.js';

export interface MemoryAudioStore extends AudioStore {
  /** Objects stored now, by key; on a versioned store also those only hidden by a marker. */
  objects: Map<string, { bytes: Uint8Array; contentType: string; versionId: string | null }>;
  /** Every put attempt, in order. */
  puts: { key: string; contentType: string }[];
  /** Keys deleted successfully, in order. */
  deletes: string[];
  /** The version ID of every successful delete, in order (null: the plain key). */
  deletedVersions: (string | null)[];
}

/**
 * An in-memory private bucket for tests. `failPut: 'after-write'` stores the object and then
 * fails, like a store that times out after writing. `hangPut` never answers until the put is
 * aborted, then fails without writing. `slowPutMs` ignores the abort: it writes the object and
 * answers only after that many milliseconds (a server that already took the bytes).
 * `failDeletes` fails that many deletes; `hangDeletes` never answer that many (a hung object
 * store). `versioned` gives each put a version ID, and a delete without that ID keeps the
 * object, like a delete marker on a versioned S3 bucket.
 */
export function createMemoryAudioStore(
  options: {
    failPut?: 'before-write' | 'after-write';
    hangPut?: boolean;
    slowPutMs?: number;
    failDeletes?: number;
    hangDeletes?: number;
    versioned?: boolean;
  } = {},
): MemoryAudioStore {
  const objects: MemoryAudioStore['objects'] = new Map();
  const puts: MemoryAudioStore['puts'] = [];
  const deletes: string[] = [];
  const deletedVersions: (string | null)[] = [];
  let deleteFailures = options.failDeletes ?? 0;
  let deleteHangs = options.hangDeletes ?? 0;
  let nextVersion = 1;
  const never = () => new Promise<never>(() => undefined);
  return {
    objects,
    puts,
    deletes,
    deletedVersions,
    async put(key, bytes, contentType, { signal }) {
      puts.push({ key, contentType });
      if (options.hangPut) {
        return new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
      if (options.slowPutMs !== undefined) {
        await new Promise((resolve) => setTimeout(resolve, options.slowPutMs));
      }
      if (options.failPut === 'before-write') throw new Error('store unavailable');
      const versionId = options.versioned ? `v${nextVersion++}` : null;
      objects.set(key, { bytes, contentType, versionId });
      if (options.failPut === 'after-write') throw new Error('store timed out');
      return { versionId };
    },
    async delete(key, versionId) {
      if (deleteHangs > 0) {
        deleteHangs -= 1;
        return never();
      }
      if (deleteFailures > 0) {
        deleteFailures -= 1;
        throw new Error('store unavailable');
      }
      const current = objects.get(key);
      // A plain delete on a versioned store only adds a marker; the audio stays.
      if (current && (!options.versioned || current.versionId === versionId)) {
        objects.delete(key);
      }
      deletes.push(key);
      deletedVersions.push(versionId);
    },
  };
}
