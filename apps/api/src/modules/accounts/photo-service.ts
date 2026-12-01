// Parent photos as a step's picture (S-26, PIC-09, BE-05): upload, list, delete, the signed
// file URL and the bytes for printing. Records live in child_photos (photos.ts), bytes in the
// private bucket (photo-files.ts). A photo goes to the bucket, the renderer and the parent's
// own browser only; nothing here reaches an LLM or STT port (photos-no-model.test.ts).
// Log lines carry fixed text and error class names only, and errors carry fixed codes only:
// photos are personal data (ANL-01).
import { randomUUID } from 'node:crypto';
import { ChildNotFoundError, type ChildProfileStore } from './children.js';
import { errorName } from './log.js';
import { inspectPhoto, type PhotoFormat } from './photo-image.js';
import { photoObjectKey, type PhotoFileStore, type StoredFile } from './photo-files.js';
import type { PhotoUrlSigner } from './photo-urls.js';
import type { PhotoKey, PhotoMetadataStore, PhotoRecord } from './photos.js';

/** Bytes per upload; the web app sends a 1024 px JPEG of a few hundred kB. */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
/** Photos per child (open question S26-4). */
export const MAX_PHOTOS_PER_CHILD = 100;

export interface PhotoView {
  id: string;
  width: number;
  height: number;
  createdAt: string;
  /** Signed, short-lived (PHOTO_URL_TTL_SECONDS). */
  url: string;
  expiresAt: string;
}

export type UploadRefusal = { refused: 'unsupported-image' | 'image-size' | 'photo-limit' };

/** A photo step whose photo was deleted: the routine cannot print until it is replaced. */
export class PhotoMissingError extends Error {
  override name = 'PhotoMissingError';
  readonly code = 'photo-missing';
  constructor() {
    super('photo-missing');
  }
}

export interface PhotoService {
  /** ChildNotFoundError for an unknown or another parent's child, checked before storing. */
  upload(
    key: PhotoKey,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<{ photo: PhotoView } | UploadRefusal>;
  list(key: PhotoKey): Promise<PhotoView[]>;
  /** Deletes the bucket object, then the record. False for a photo the child does not have. */
  remove(key: PhotoKey, photoId: string): Promise<boolean>;
  /** The routines module's check for a `set-photo` edit. */
  owns(key: PhotoKey, photoId: string): Promise<boolean>;
  /** Signed URLs for the child's own photos among `photoIds`, in the order given. */
  urls(key: PhotoKey, photoIds: readonly string[]): Promise<{ photoId: string; url: string }[]>;
  /** The signed file route: the bytes, when `e` and `s` are a valid signature for the photo. */
  file(
    photoId: string,
    e: unknown,
    s: unknown,
  ): Promise<{ contentType: string; bytes: Uint8Array } | 'invalid-signature' | 'not-found'>;
  /** packages/renderer `RenderAssets.photo`. PhotoMissingError when it is gone. */
  renderAsset(photoId: string): Promise<{ format: PhotoFormat; bytes: Uint8Array }>;
  /** Deletes the bucket objects of one child; run before the child is deleted. */
  deleteChildFiles(key: PhotoKey): Promise<void>;
  /** Deletes every bucket object of the account; run before the account's data is deleted. */
  deleteAccountFiles(accountId: string): Promise<void>;
  /** Deletes the bucket objects of these records (account deletion, S-33). */
  deleteFiles(files: readonly StoredFile[]): Promise<void>;
  /** Every photo file of the account for the export ZIP (S-33), oldest first. */
  exportFiles(accountId: string): Promise<PhotoFileExport[]>;
  /** Like exportFiles, one file at a time, so the ZIP holds one photo in memory (S-33). */
  exportFileStream(accountId: string): AsyncGenerator<PhotoFileExport>;
}

export interface PhotoFileExport {
  photoId: string;
  contentType: string;
  bytes: Uint8Array;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPhotoService(deps: {
  children: Pick<ChildProfileStore, 'get'>;
  metadata: PhotoMetadataStore;
  files: PhotoFileStore;
  signer: PhotoUrlSigner;
  /**
   * Stored PDFs (S-25): a PDF of the child may print the photo, so they are deleted before
   * the photo is (PRV-05). Without it, no PDFs are stored.
   */
  pdfs?: { removeChildPdfs(key: PhotoKey): Promise<void> };
  /** Fixed text and error class names only (ANL-01). */
  log: (line: string) => void;
}): PhotoService {
  const { children, metadata, files, signer, log } = deps;
  const view = (record: PhotoRecord): PhotoView => {
    const { url, expiresAt } = signer.sign(record.id);
    return {
      id: record.id,
      width: record.width,
      height: record.height,
      createdAt: record.createdAt.toISOString(),
      url,
      expiresAt: expiresAt.toISOString(),
    };
  };
  const removeFile = (record: PhotoRecord) =>
    files.delete(photoObjectKey(record.id), record.objectVersion);
  const read = async (record: PhotoRecord) =>
    files.get(photoObjectKey(record.id), record.objectVersion);
  // A file that is gone from the bucket is left out; its record stays in the account JSON.
  async function* exportFileStream(accountId: string): AsyncGenerator<PhotoFileExport> {
    for (const record of await metadata.ofAccount(accountId)) {
      const bytes = await read(record);
      if (bytes) yield { photoId: record.id, contentType: record.contentType, bytes };
    }
  }

  return {
    async upload(key, bytes, contentType) {
      const checked = inspectPhoto(bytes, contentType);
      if ('refused' in checked) return checked;
      // The child first, so a refused request never reaches the bucket; insert() checks again.
      if (!(await children.get(key.accountId, key.childId))) throw new ChildNotFoundError();
      if ((await metadata.count(key)) >= MAX_PHOTOS_PER_CHILD) return { refused: 'photo-limit' };
      const id = randomUUID();
      const objectKey = photoObjectKey(id);
      const { versionId } = await files.put(objectKey, checked.bytes, checked.contentType);
      try {
        const record = await metadata.insert(key, {
          id,
          contentType: checked.contentType,
          width: checked.width,
          height: checked.height,
          byteSize: checked.bytes.byteLength,
          objectVersion: versionId,
        });
        return { photo: view(record) };
      } catch (error) {
        // No record, no file: an object nobody can reach must not stay in the bucket.
        await files.delete(objectKey, versionId).catch((deleteError: unknown) => {
          log(
            `accounts: photo file delete after a failed upload failed (${errorName(deleteError)})`,
          );
        });
        throw error;
      }
    },
    list: async (key) => (await metadata.list(key)).map(view),
    async remove(key, photoId) {
      const record = await metadata.get(key, photoId);
      if (!record) return false;
      await deps.pdfs?.removeChildPdfs(key);
      await removeFile(record);
      return metadata.remove(key, photoId);
    },
    owns: async (key, photoId) => UUID.test(photoId) && (await metadata.get(key, photoId)) !== null,
    async urls(key, photoIds) {
      const own = new Map((await metadata.list(key)).map((r) => [r.id, r]));
      const out: { photoId: string; url: string }[] = [];
      for (const photoId of new Set(photoIds)) {
        const record = own.get(photoId);
        if (record) out.push({ photoId, url: signer.sign(photoId).url });
      }
      return out;
    },
    async file(photoId, e, s) {
      if (!UUID.test(photoId) || !signer.verify(photoId, e, s)) return 'invalid-signature';
      const record = await metadata.byId(photoId);
      const bytes = record ? await read(record) : null;
      if (!record || !bytes) return 'not-found';
      return { contentType: record.contentType, bytes };
    },
    async renderAsset(photoId) {
      const record = UUID.test(photoId) ? await metadata.byId(photoId) : null;
      const bytes = record ? await read(record) : null;
      if (!record || !bytes) throw new PhotoMissingError();
      return { format: record.contentType === 'image/png' ? 'png' : 'jpg', bytes };
    },
    async deleteChildFiles(key) {
      for (const record of await metadata.list(key)) await removeFile(record);
    },
    async deleteAccountFiles(accountId) {
      for (const record of await metadata.ofAccount(accountId)) await removeFile(record);
    },
    async deleteFiles(stored) {
      for (const file of stored) await files.delete(photoObjectKey(file.id), file.objectVersion);
    },
    async exportFiles(accountId) {
      const out: PhotoFileExport[] = [];
      for await (const file of exportFileStream(accountId)) out.push(file);
      return out;
    },
    exportFileStream,
  };
}
