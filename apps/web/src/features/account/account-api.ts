// Client for export my data and delete account (S-33, PRV-05), routes of the API accounts
// module. Answers are checked here, at the boundary. A deletion clears the PDFs kept on this
// device once the server deleted the account; other devices keep theirs until logout there.
import { forgetLastChild } from '../routines/last-child';
import { clearSavedPdfs, deviceCaches, type CacheStorageLike } from '../saved/saved-pdfs';

export const ACCOUNT_EXPORT_URL = '/v1/account/export';
export const ACCOUNT_DELETE_URL = '/v1/account/delete';
/** The file name the download gets. */
export const EXPORT_FILE_NAME = 'picto-export.zip';

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export type DownloadResult = Blob | 'login-required' | 'too-large' | 'failed';

/** The parent's data as one ZIP (account JSON, routines, photos, PDFs). */
export async function downloadMyData(fetchImpl: typeof fetch = fetch): Promise<DownloadResult> {
  try {
    const res = await fetchImpl(ACCOUNT_EXPORT_URL, { method: 'POST' });
    if (res.status === 401) return 'login-required';
    if (res.status === 413) return 'too-large';
    if (!res.ok || res.headers.get('content-type') !== 'application/zip') return 'failed';
    return await res.blob();
  } catch {
    return 'failed';
  }
}

/**
 * Deleting the account needs a login from the last 10 minutes (S33-9, the API's
 * FRESH_LOGIN_MAX_AGE_MS); the page names the number.
 */
export const FRESH_LOGIN_MINUTES = 10;

export type DeleteResult =
  { confirmationSent: boolean } | 'mismatch' | 'fresh-login-required' | 'login-required' | 'failed';

/**
 * Deletes the account; `confirmEmail` is the address the parent typed in the confirm step.
 * After the server answered that it deleted the account, the PDFs on this device go too.
 */
export async function deleteMyAccount(
  confirmEmail: string,
  fetchImpl: typeof fetch = fetch,
  storage: CacheStorageLike | undefined = deviceCaches(),
): Promise<DeleteResult> {
  let body: unknown;
  try {
    const res = await fetchImpl(ACCOUNT_DELETE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ confirmEmail: confirmEmail.trim() }),
    });
    body = await res.json().catch(() => undefined);
    if (res.status === 400) {
      return isObject(body) && body['error'] === 'confirmation-mismatch' ? 'mismatch' : 'failed';
    }
    if (res.status === 401) return 'login-required';
    if (res.status === 403 && isObject(body) && body['error'] === 'fresh-login-required') {
      return 'fresh-login-required';
    }
    if (!res.ok) return 'failed';
  } catch {
    return 'failed';
  }
  if (
    !isObject(body) ||
    body['deleted'] !== true ||
    typeof body['confirmationSent'] !== 'boolean'
  ) {
    return 'failed';
  }
  await clearSavedPdfs(storage).catch(() => undefined);
  forgetLastChild();
  return { confirmationSent: body['confirmationSent'] };
}
