// deleteAccount's files for database tests that store no photo or PDF (S-33): both are
// required, so a test that skips the bucket says so here.
import type { AccountFiles } from '../repository.js';

const none: AccountFiles = {
  deleteAccountFiles: () => Promise.resolve(),
  deleteFiles: () => Promise.resolve(),
};

export const NO_ACCOUNT_FILES = { photoFiles: none, pdfFiles: none };
