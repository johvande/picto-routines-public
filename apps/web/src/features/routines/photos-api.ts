// Client for the parent photo routes of the API (S-26, PIC-09). The photo is cropped and
// re-encoded in the browser first (crop.ts); only those bytes are sent, never the file name.
// Photos are shown through the short-lived signed URLs the API answers (BE-05); a URL is
// accepted only in the exact shape of the API's file route, so an answer cannot point an
// image at another site. Answers are checked here, at the boundary.
import { CHILDREN_URL } from '../children/children-api';

export interface OwnPhoto {
  id: string;
  /** Signed, relative URL on the API's file route; it stops working after a few minutes. */
  url: string;
}

export type UploadError = 'too-large' | 'unsupported' | 'limit' | 'login-required' | 'failed';

// The API's `/v1/photo-files/<uuid>?e=<seconds>&s=<base64url>` and nothing else. Identifiers
// and base64url, not user text.
const PHOTO_URL =
  /^\/v1\/photo-files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\?e=[0-9]{1,12}&s=[A-Za-z0-9_-]{1,100}$/;

/** The URL when it is exactly a signed URL on the API's photo file route, else null. */
export const safePhotoUrl = (raw: unknown): string | null =>
  typeof raw === 'string' && PHOTO_URL.test(raw) ? raw : null;

const photosUrl = (childId: string) => `${CHILDREN_URL}/${encodeURIComponent(childId)}/photos`;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function ownPhoto(raw: unknown): OwnPhoto | null {
  if (!isObject(raw) || typeof raw['id'] !== 'string') return null;
  const url = safePhotoUrl(raw['url']);
  return url ? { id: raw['id'], url } : null;
}

/** The child's photos, newest first, with fresh URLs. */
export async function listPhotos(
  childId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<OwnPhoto[] | 'failed'> {
  try {
    const res = await fetchImpl(photosUrl(childId), { headers: { accept: 'application/json' } });
    if (!res.ok) return 'failed';
    const body: unknown = await res.json();
    if (!isObject(body) || !Array.isArray(body['photos'])) return 'failed';
    return (body['photos'] as unknown[]).map(ownPhoto).filter((p): p is OwnPhoto => p !== null);
  } catch {
    return 'failed';
  }
}

const UPLOAD_ERRORS: Record<string, UploadError> = {
  'photo-too-large': 'too-large',
  'unsupported-image': 'unsupported',
  'image-size': 'unsupported',
  'photo-limit': 'limit',
};

/** Uploads the cropped photo (a JPEG from the canvas) for the child. */
export async function uploadPhoto(
  childId: string,
  image: Blob,
  fetchImpl: typeof fetch = fetch,
): Promise<{ photo: OwnPhoto } | { error: UploadError }> {
  try {
    const res = await fetchImpl(photosUrl(childId), {
      method: 'POST',
      headers: { 'content-type': image.type || 'image/jpeg', accept: 'application/json' },
      // The bytes, not the Blob: some engines do not pass a Blob body to request interceptors
      // (service worker, e2e fakes), and the API reads the raw body either way.
      body: await image.arrayBuffer(),
    });
    const body: unknown = await res.json().catch(() => undefined);
    if (res.ok) {
      const photo = isObject(body) ? ownPhoto(body['photo']) : null;
      return photo ? { photo } : { error: 'failed' };
    }
    if (res.status === 401) return { error: 'login-required' };
    const code = isObject(body) && typeof body['error'] === 'string' ? body['error'] : '';
    return {
      error: (Object.hasOwn(UPLOAD_ERRORS, code) ? UPLOAD_ERRORS[code] : undefined) ?? 'failed',
    };
  } catch {
    return { error: 'failed' };
  }
}

/** Deletes the photo from the private bucket; steps that use it then need another picture. */
export async function deletePhoto(
  childId: string,
  photoId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<'deleted' | 'failed'> {
  try {
    const res = await fetchImpl(`${photosUrl(childId)}/${encodeURIComponent(photoId)}`, {
      method: 'DELETE',
    });
    return res.ok ? 'deleted' : 'failed';
  } catch {
    return 'failed';
  }
}
