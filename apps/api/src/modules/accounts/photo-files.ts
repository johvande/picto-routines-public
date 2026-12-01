// Where parent photo bytes live (S-26, BE-05): the private bucket, behind this port. The S3
// adapter is s3-photo-store.ts; tests use memoryPhotoFiles. Keys are `photos/<random UUID>`,
// with no account or child ID in them, like the audio keys (S-27).

export interface PhotoFileStore {
  /** Returns the version ID on a versioned bucket, else null. */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<{ versionId: string | null }>;
  /** The bytes, or null when the object does not exist. */
  get(key: string, versionId: string | null): Promise<Uint8Array | null>;
  /**
   * Deletes exactly `versionId`, or the plain key when it is null. Succeeds for an object that
   * does not exist (S3 DeleteObject semantics).
   */
  delete(key: string, versionId: string | null): Promise<void>;
}

export const photoObjectKey = (photoId: string): string => `photos/${photoId}`;

/** A photo or PDF record's bucket object: the record ID and the object version (S-33). */
export interface StoredFile {
  id: string;
  objectVersion: string | null;
}

/** Validate at the boundary (DB read): `id` and `object_version` of a photo or PDF row. */
export const storedFile = (row: Record<string, unknown>): StoredFile => {
  const version = row['object_version'];
  return { id: String(row['id']), objectVersion: typeof version === 'string' ? version : null };
};

export interface MemoryPhotoFiles extends PhotoFileStore {
  readonly objects: Map<
    string,
    { bytes: Uint8Array; contentType: string; versionId: string | null }
  >;
  /** Every delete call, in order. */
  readonly deletes: { key: string; versionId: string | null }[];
}

/** In-memory test double. `versioned` makes puts report version IDs v1, v2 and so on. */
export function memoryPhotoFiles(options: { versioned?: boolean } = {}): MemoryPhotoFiles {
  const objects: MemoryPhotoFiles['objects'] = new Map();
  const deletes: MemoryPhotoFiles['deletes'] = [];
  let version = 0;
  return {
    objects,
    deletes,
    put(key, bytes, contentType) {
      const versionId = options.versioned ? `v${(version += 1)}` : null;
      objects.set(key, { bytes: new Uint8Array(bytes), contentType, versionId });
      return Promise.resolve({ versionId });
    },
    get(key, versionId) {
      const object = objects.get(key);
      if (!object || (versionId !== null && object.versionId !== versionId)) {
        return Promise.resolve(null);
      }
      return Promise.resolve(new Uint8Array(object.bytes));
    },
    delete(key, versionId) {
      deletes.push({ key, versionId });
      const object = objects.get(key);
      if (object && (versionId === null || object.versionId === versionId)) objects.delete(key);
      return Promise.resolve();
    },
  };
}
