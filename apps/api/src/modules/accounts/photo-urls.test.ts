import { describe, expect, it } from 'vitest';
import { PHOTO_FILES_PATH, PHOTO_URL_TTL_SECONDS, createPhotoUrlSigner } from './photo-urls.js';

const SECRET = 'a-test-secret-that-is-long-enough-1234';
const ID = '0b6f8a52-3c1d-4e5f-8a9b-0c1d2e3f4a5b';

function signer(nowMs: number, secret = SECRET) {
  return createPhotoUrlSigner(secret, { now: () => new Date(nowMs) });
}

const query = (url: string) => Object.fromEntries(new URL(url, 'http://x').searchParams);

describe('photo URL signer', () => {
  it('signs a URL on the file route that expires after the time limit', () => {
    const now = Date.UTC(2026, 10, 1, 12);
    const { url, expiresAt } = signer(now).sign(ID);
    expect(url.startsWith(PHOTO_FILES_PATH.replace(':photoId', ID) + '?')).toBe(true);
    expect(expiresAt.getTime()).toBe(now + PHOTO_URL_TTL_SECONDS * 1000);
    expect(PHOTO_URL_TTL_SECONDS).toBeLessThanOrEqual(600);
    const { e, s } = query(url);
    expect(signer(now + 1000).verify(ID, e, s)).toBe(true);
  });

  it('refuses an expired URL', () => {
    const now = Date.UTC(2026, 10, 1, 12);
    const { e, s } = query(signer(now).sign(ID).url);
    expect(signer(now + (PHOTO_URL_TTL_SECONDS + 1) * 1000).verify(ID, e, s)).toBe(false);
  });

  it('refuses a changed photo ID, expiry or signature, and another key', () => {
    const now = Date.UTC(2026, 10, 1, 12);
    const { e = '', s = '' } = query(signer(now).sign(ID).url);
    const check = signer(now);
    expect(check.verify(ID.replace('0b', '1b'), e, s)).toBe(false);
    expect(check.verify(ID, String(Number(e) + 1), s)).toBe(false);
    expect(check.verify(ID, e, s.slice(0, -2) + (s.endsWith('A') ? 'BB' : 'AA'))).toBe(false);
    expect(check.verify(ID, e, undefined)).toBe(false);
    expect(check.verify(ID, undefined, s)).toBe(false);
    expect(signer(now, `${SECRET}-other`).verify(ID, e, s)).toBe(false);
  });

  it('refuses an expiry further ahead than any URL it signs', () => {
    const now = Date.UTC(2026, 10, 1, 12);
    const far = signer(now + 3600_000).sign(ID);
    const { e, s } = query(far.url);
    expect(signer(now).verify(ID, e, s)).toBe(false);
  });
});
