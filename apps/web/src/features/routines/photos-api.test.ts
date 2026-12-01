import { describe, expect, it } from 'vitest';
import { deletePhoto, listPhotos, safePhotoUrl, uploadPhoto } from './photos-api';

function fakeFetch(status: number, body?: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const impl = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  };
  return { impl: impl as typeof fetch, calls };
}

const CHILD = '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d';
const PHOTO = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
const view = {
  id: PHOTO,
  width: 1024,
  height: 1024,
  createdAt: '2026-11-01T08:00:00.000Z',
  url: `/v1/photo-files/${PHOTO}?e=1&s=x`,
  expiresAt: '2026-11-01T08:05:00.000Z',
};

describe('photos API client (S-26)', () => {
  it('lists the child photos, keeping only signed URLs on our own file route', async () => {
    const evil = [
      { ...view, id: 'b', url: 'javascript:alert(1)' },
      { ...view, id: 'c', url: 'https://evil.example/v1/photo-files/x?e=1&s=x' },
      { ...view, id: 'd', url: '//evil.example/v1/photo-files/x?e=1&s=x' },
    ];
    const { impl, calls } = fakeFetch(200, { photos: [view, ...evil] });
    const out = await listPhotos(CHILD, impl);
    expect(calls[0]?.url).toBe(`/v1/children/${CHILD}/photos`);
    expect(out).toEqual([{ id: PHOTO, url: `/v1/photo-files/${PHOTO}?e=1&s=x` }]);
  });

  it('accepts exactly the file route shape as a photo URL', () => {
    expect(safePhotoUrl(`/v1/photo-files/${PHOTO}?e=1730448000&s=Ab-_9`)).toBe(
      `/v1/photo-files/${PHOTO}?e=1730448000&s=Ab-_9`,
    );
    expect(safePhotoUrl(`/v1/photo-files/${PHOTO}?e=1&s=x"onerror=1`)).toBeNull();
    expect(safePhotoUrl(`/v1/photo-files/../x?e=1&s=x`)).toBeNull();
  });

  it('answers failed for a refused or broken list', async () => {
    expect(await listPhotos(CHILD, fakeFetch(500).impl)).toBe('failed');
    expect(await listPhotos(CHILD, fakeFetch(200, { photos: 'x' }).impl)).toBe('failed');
  });

  it('uploads the cropped JPEG as the request body, never a file name', async () => {
    const { impl, calls } = fakeFetch(201, { photo: view });
    const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
    const out = await uploadPhoto(CHILD, blob, impl);
    expect(out).toEqual({ photo: { id: PHOTO, url: view.url } });
    expect(calls[0]?.url).toBe(`/v1/children/${CHILD}/photos`);
    expect(calls[0]?.init?.method).toBe('POST');
    expect(new Uint8Array(calls[0]?.init?.body as ArrayBuffer)).toEqual(
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    );
    expect(new Headers(calls[0]?.init?.headers).get('content-type')).toBe('image/jpeg');
  });

  it('names the upload refusals the parent can act on', async () => {
    const refused = async (status: number, error: string) =>
      uploadPhoto(CHILD, new Blob([]), fakeFetch(status, { error }).impl);
    expect(await refused(413, 'photo-too-large')).toEqual({ error: 'too-large' });
    expect(await refused(415, 'unsupported-image')).toEqual({ error: 'unsupported' });
    expect(await refused(422, 'image-size')).toEqual({ error: 'unsupported' });
    expect(await refused(409, 'photo-limit')).toEqual({ error: 'limit' });
    expect(await refused(401, 'login-required')).toEqual({ error: 'login-required' });
    expect(await refused(500, 'photo-failed')).toEqual({ error: 'failed' });
  });

  it('deletes a photo', async () => {
    const { impl, calls } = fakeFetch(204);
    expect(await deletePhoto(CHILD, PHOTO, impl)).toBe('deleted');
    expect(calls[0]?.url).toBe(`/v1/children/${CHILD}/photos/${PHOTO}`);
    expect(calls[0]?.init?.method).toBe('DELETE');
    expect(await deletePhoto(CHILD, PHOTO, fakeFetch(500).impl)).toBe('failed');
  });
});
