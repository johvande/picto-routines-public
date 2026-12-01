// Short-lived signed URLs for parent photos (S-26, BE-05). The private bucket is never public:
// the browser gets a URL on the API's file route that names the photo, an expiry and an
// HMAC-SHA256 signature over both, and the route streams the bytes from the bucket. The key
// is derived from the login secret (PICTO_AUTH_SECRET) with HKDF, so no new secret exists.
// Bucket presigned URLs need a package the API does not have yet (open question S26-1).

import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

export const PHOTO_FILES_PATH = '/v1/photo-files/:photoId';

/** How long a signed URL works. The editor asks for fresh URLs with every routine answer. */
export const PHOTO_URL_TTL_SECONDS = 300;

/** Clock difference allowed between the server that signed and the one that checks. */
const CLOCK_SKEW_SECONDS = 60;

export interface PhotoUrlSigner {
  /** A relative URL (same origin as the API) and when it stops working. */
  sign(photoId: string): { url: string; expiresAt: Date };
  /** True when `e` and `s` are this signer's, for this photo, and not expired. */
  verify(photoId: string, e: unknown, s: unknown): boolean;
}

export function createPhotoUrlSigner(
  secret: string,
  options: { now?: () => Date; ttlSeconds?: number } = {},
): PhotoUrlSigner {
  return createFileUrlSigner(secret, {
    ...options,
    path: PHOTO_FILES_PATH,
    info: 'picto photo file urls v1',
  });
}

/**
 * A signer for one file route (`path` ends in its `:id` parameter). `info` is the HKDF
 * context: each route has its own key, so a URL signed for one kind of file never verifies
 * on another route (S-25 stored PDFs next to the S-26 photos).
 */
export function createFileUrlSigner(
  secret: string,
  options: { path: string; info: string; now?: () => Date; ttlSeconds?: number },
): PhotoUrlSigner {
  const key = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), options.info, 32));
  const now = options.now ?? (() => new Date());
  const ttl = options.ttlSeconds ?? PHOTO_URL_TTL_SECONDS;
  const param = options.path.slice(options.path.lastIndexOf(':'));
  const mac = (fileId: string, expires: string) =>
    createHmac('sha256', key).update(`${fileId}\n${expires}`).digest();

  return {
    sign(fileId) {
      const expires = Math.floor(now().getTime() / 1000) + ttl;
      const e = String(expires);
      const s = mac(fileId, e).toString('base64url');
      const path = options.path.replace(param, encodeURIComponent(fileId));
      return { url: `${path}?e=${e}&s=${s}`, expiresAt: new Date(expires * 1000) };
    },
    verify(photoId, e, s) {
      if (typeof e !== 'string' || typeof s !== 'string' || !/^[0-9]{1,12}$/.test(e)) return false;
      const seconds = Math.floor(now().getTime() / 1000);
      const expires = Number(e);
      if (expires < seconds || expires > seconds + ttl + CLOCK_SKEW_SECONDS) return false;
      const given = Buffer.from(s, 'base64url');
      const expected = mac(photoId, e);
      return given.length === expected.length && timingSafeEqual(given, expected);
    },
  };
}
