// Export my data and delete account (S-33, PRV-05).
// - exportArchive: one ZIP with `account.json` (exportAccountAuthData: login data, children,
//   consents, symbol choices, routines with every version, photo and PDF records, opt-ins),
//   `routines/<routine ID>/version-<n>.json` (every stored version as is, schema-valid),
//   `photos/<photo ID>.<png|jpg>` and `pdfs/<PDF ID>.pdf`. Files are read from the bucket one at
//   a time while the ZIP streams; the size is checked from the records before anything is sent.
// - deleteAccount: bucket files first, then every row in one transaction, then the files of
//   records stored meanwhile (deleteAccount in repository.ts, S33-8), then the in-process caches
//   that hold the account (listeners), then the confirmation email to the address read before
//   the purge.
// Nothing here logs an address, a name or content: log lines carry fixed text and error names.
import { exportAiKey, type AiKeyStore } from './ai-keys.js';
import { exportAccountAuthData, type AccountsStore } from './account-data.js';
import type { AccountDeletedMessage } from './email.js';
import type { PdfFileExport } from './pdf-service.js';
import type { PhotoFileExport } from './photo-service.js';
import { errorName } from './log.js';
import {
  AccountFilesLeftError,
  deleteAccount,
  deleteAccountMemory,
  type AccountFiles,
  type DeletedAuthData,
} from './repository.js';
import { exportAccountRoutineDocuments } from './routine-versions.js';
import { AUTH_TABLES } from './settings.js';
import { ZIP_MAX_ENTRIES, zipStream, type ZipEntry } from './zip.js';

/** Largest export ZIP (open question S33-3): well inside the 4 GiB of a ZIP without ZIP64. */
export const EXPORT_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** Local header, central header and the name twice per entry, with room for long names. */
const PER_ENTRY_OVERHEAD = 30 + 46 + 2 * 120;

export interface DataRightsDeps {
  database: AccountsStore;
  /** The account's photo files (S-26); without a bucket there are none. */
  photos?:
    | (AccountFiles & { exportFileStream?(accountId: string): AsyncIterable<PhotoFileExport> })
    | undefined;
  /** The account's stored PDFs (S-25). */
  pdfs?:
    | (AccountFiles & { exportFileStream?(accountId: string): AsyncIterable<PdfFileExport> })
    | undefined;
  /**
   * The parent's own AI key (ADR-0089): provider, model and last four characters go into
   * account.json as `ownAiKeys`, never the key itself.
   */
  aiKeys?: Pick<AiKeyStore, 'summary'> | undefined;
  emailSender: { sendAccountDeleted(message: AccountDeletedMessage): Promise<void> };
  /** Fixed text and error names only (ANL-01). */
  log: (line: string) => void;
  /** Default EXPORT_MAX_BYTES; tests pass a small one. */
  maxBytes?: number;
}

export interface DataRights {
  /** The ZIP as chunks; null for an unknown account; `too-large` over the size limit. */
  exportArchive(accountId: string): Promise<AsyncIterable<Uint8Array> | null | 'too-large'>;
  /**
   * Purges the account and then sends the confirmation. Throws when the purge fails (nothing
   * is deleted from the database then, so it can run again); a failed email does not throw,
   * nor does a failed delete of files after the rows are gone (logged by error class, S33-8).
   */
  deleteAccount(user: {
    id: string;
    email: string;
    locale: string;
  }): Promise<{ confirmationSent: boolean }>;
  /** In-process caches that hold account data register their purge here (S-33). */
  onAccountDeleted(listener: (accountId: string) => void): void;
}

/** Without the private bucket no photo or PDF can be stored, so there is no file to delete. */
const NO_BUCKET: AccountFiles = {
  deleteAccountFiles: () => Promise.resolve(),
  deleteFiles: () => Promise.resolve(),
};

const encode = (value: unknown): Uint8Array =>
  new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);

export function createDataRights(deps: DataRightsDeps): DataRights {
  const { database, photos, pdfs, aiKeys, emailSender, log } = deps;
  const maxBytes = deps.maxBytes ?? EXPORT_MAX_BYTES;
  const listeners: ((accountId: string) => void)[] = [];

  return {
    async exportArchive(accountId) {
      const account = await exportAccountAuthData(database, accountId);
      if (!account) return null;
      const routines = await exportAccountRoutineDocuments(database, accountId);
      const head: ZipEntry[] = [
        {
          name: 'account.json',
          bytes: encode({
            ...account,
            ownAiKeys: exportAiKey((await aiKeys?.summary(accountId)) ?? null),
          }),
        },
        ...routines.map((r) => ({
          name: `routines/${r.routineId}/version-${r.version}.json`,
          bytes: encode(r.document),
        })),
      ];
      const files = account.children.flatMap((c) => [...c.photos, ...c.pdfs]);
      const size =
        head.reduce((n, e) => n + e.bytes.byteLength + PER_ENTRY_OVERHEAD, 0) +
        files.reduce((n, f) => n + f.byteSize + PER_ENTRY_OVERHEAD, 22);
      if (size > maxBytes || head.length + files.length > ZIP_MAX_ENTRIES) return 'too-large';

      async function* entries(): AsyncGenerator<ZipEntry> {
        yield* head;
        for await (const p of photos?.exportFileStream?.(accountId) ?? []) {
          const ext = p.contentType === 'image/png' ? 'png' : 'jpg';
          yield { name: `photos/${p.photoId}.${ext}`, bytes: p.bytes };
        }
        for await (const p of pdfs?.exportFileStream?.(accountId) ?? []) {
          yield { name: `pdfs/${p.pdfId}.pdf`, bytes: p.bytes };
        }
      }
      // An error after the answer started can only cut the download short; log it (by name).
      async function* logged(): AsyncGenerator<Uint8Array> {
        try {
          yield* zipStream(entries(), { maxBytes });
        } catch (error) {
          log(`accounts: export stream failed (${errorName(error)})`);
          throw error;
        }
      }
      return logged();
    },

    async deleteAccount(user) {
      // The address and language were read before the purge (the caller's logged-in user).
      const message: AccountDeletedMessage = { to: user.email, locale: user.locale };
      let existed: boolean;
      if (database.kind === 'postgres') {
        let deleted: DeletedAuthData;
        try {
          deleted = await deleteAccount(database.pool, user.id, {
            photoFiles: photos ?? NO_BUCKET,
            pdfFiles: pdfs ?? NO_BUCKET,
          });
        } catch (error) {
          // The rows are gone: finish the purge, and leave the left files to the log (S33-8).
          if (!(error instanceof AccountFilesLeftError)) throw error;
          log(`accounts: bucket files left after account deletion (${errorName(error.cause)})`);
          deleted = error.deleted;
        }
        existed = deleted.users > 0;
      } else {
        await photos?.deleteAccountFiles(user.id);
        await pdfs?.deleteAccountFiles(user.id);
        existed = (database.db[AUTH_TABLES.user] ?? []).some((u) => u['id'] === user.id);
        deleteAccountMemory(database.db, user.id);
      }
      for (const listener of listeners) {
        try {
          listener(user.id);
        } catch (error) {
          log(`accounts: cache purge after account deletion failed (${errorName(error)})`);
        }
      }
      // A second request for an account that is already gone sends no second email.
      if (!existed) return { confirmationSent: false };
      try {
        await emailSender.sendAccountDeleted(message);
        return { confirmationSent: true };
      } catch (error) {
        log(`accounts: account deletion confirmation email failed (${errorName(error)})`);
        return { confirmationSent: false };
      }
    },

    onAccountDeleted(listener) {
      listeners.push(listener);
    },
  };
}
