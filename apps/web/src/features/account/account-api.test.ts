import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAST_CHILD_KEY } from '../routines/last-child';
import { SAVED_PDFS_CACHE, type CacheStorageLike } from '../saved/saved-pdfs';
import {
  ACCOUNT_DELETE_URL,
  ACCOUNT_EXPORT_URL,
  deleteMyAccount,
  downloadMyData,
} from './account-api';

// Export my data and delete account (S-33): the client checks answers at the boundary, and a
// deletion clears the PDFs kept on this device, only after the server deleted the account.

const respond = (status: number, body?: unknown, type = 'application/json') =>
  Promise.resolve(
    new Response(
      body === undefined
        ? null
        : type === 'application/json'
          ? JSON.stringify(body)
          : (body as BodyInit),
      {
        status,
        headers: { 'content-type': type },
      },
    ),
  );

function recorder(answer: () => Promise<Response>) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl = ((url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return answer();
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function storage() {
  const deleted: string[] = [];
  const caches: CacheStorageLike = {
    open: () => Promise.reject(new Error('not used')),
    delete: (name) => (deleted.push(name), Promise.resolve(true)),
  };
  return { caches, deleted };
}

describe('downloadMyData', () => {
  it('posts to the export route and answers the ZIP as a blob', async () => {
    const { calls, fetchImpl } = recorder(() => respond(200, 'PK', 'application/zip'));
    const result = await downloadMyData(fetchImpl);
    expect(calls).toEqual([{ url: ACCOUNT_EXPORT_URL, init: { method: 'POST' } }]);
    expect(result).toBeInstanceOf(Blob);
    expect(await (result as Blob).text()).toBe('PK');
  });

  it.each([
    [401, 'login-required', 'application/json'],
    [413, 'too-large', 'application/json'],
    [500, 'failed', 'application/json'],
    [200, 'failed', 'text/html'],
  ] as const)('answers %s as %s', async (status, expected, type: string) => {
    const { fetchImpl } = recorder(() => respond(status, {}, type));
    expect(await downloadMyData(fetchImpl)).toBe(expected);
  });

  it('answers failed when the network fails', async () => {
    const { fetchImpl } = recorder(() => Promise.reject(new TypeError('offline')));
    expect(await downloadMyData(fetchImpl)).toBe('failed');
  });
});

describe('deleteMyAccount', () => {
  // A store of its own in every test: Node's own localStorage warns when it has no file.
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('forgets the last used child only after the account is deleted', async () => {
    const data = new Map([[LAST_CHILD_KEY, 'c1']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    });
    await deleteMyAccount(
      'a@example.org',
      recorder(() => respond(500, {})).fetchImpl,
      storage().caches,
    );
    expect(data.get(LAST_CHILD_KEY)).toBe('c1');
    await deleteMyAccount(
      'a@example.org',
      recorder(() => respond(200, { deleted: true, confirmationSent: true })).fetchImpl,
      storage().caches,
    );
    expect(data.has(LAST_CHILD_KEY)).toBe(false);
  });

  it('sends the typed address, then clears the device PDFs', async () => {
    const { calls, fetchImpl } = recorder(() =>
      respond(200, { deleted: true, confirmationSent: true }),
    );
    const { caches, deleted } = storage();
    expect(await deleteMyAccount(' ouder@example.org ', fetchImpl, caches)).toEqual({
      confirmationSent: true,
    });
    expect(calls[0]?.url).toBe(ACCOUNT_DELETE_URL);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ confirmEmail: 'ouder@example.org' });
    expect(deleted).toEqual([SAVED_PDFS_CACHE]);
  });

  it.each([
    [400, { error: 'confirmation-mismatch' }, 'mismatch'],
    [401, { error: 'login-required' }, 'login-required'],
    [403, { error: 'fresh-login-required' }, 'fresh-login-required'],
    [403, { error: 'forbidden-origin' }, 'failed'],
    [500, { error: 'account-delete-failed' }, 'failed'],
    [200, { deleted: 'yes' }, 'failed'],
  ] as const)('answers %s %j as %s and keeps the device PDFs', async (status, body, expected) => {
    const { fetchImpl } = recorder(() => respond(status, body));
    const { caches, deleted } = storage();
    expect(await deleteMyAccount('ouder@example.org', fetchImpl, caches)).toBe(expected);
    expect(deleted).toEqual([]);
  });

  it('reports a confirmation email that was not sent', async () => {
    const { fetchImpl } = recorder(() => respond(200, { deleted: true, confirmationSent: false }));
    expect(await deleteMyAccount('a@example.org', fetchImpl, storage().caches)).toEqual({
      confirmationSent: false,
    });
  });
});
