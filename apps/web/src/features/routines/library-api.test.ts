import { describe, expect, it, vi } from 'vitest';
import {
  clearSnapshotName,
  deleteRoutine,
  duplicateRoutine,
  fetchHistory,
  fetchRoutineList,
  restoreVersion,
  setSnapshotName,
} from './library-api';

// Saved routines of a child (S-29): answers are checked here, at the boundary.

const CHILD = 'c1';
const R = '00000000-0000-4000-8000-000000000001';
const json = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const fake = (res: Response) =>
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => res);

describe('fetchRoutineList', () => {
  it('reads the routines of the child', async () => {
    const f = fake(
      json(200, {
        routines: [
          {
            id: R,
            title: 'Ochtend',
            version: 3,
            versionCount: 3,
            stepCount: 7,
            createdAt: '2026-10-01T07:00:00.000Z',
            updatedAt: '2026-10-02T07:00:00.000Z',
            names: ['schooldagen'],
          },
          {
            id: 'r2',
            title: null,
            version: 1,
            versionCount: 1,
            stepCount: null,
            createdAt: '2026-10-01T07:00:00.000Z',
            updatedAt: '2026-10-01T07:00:00.000Z',
            names: [],
          },
        ],
      }),
    );
    const out = await fetchRoutineList(CHILD, f as unknown as typeof fetch);
    expect(f.mock.calls[0]?.[0]).toBe('/v1/children/c1/routines');
    expect(out).toEqual({
      routines: [
        {
          id: R,
          title: 'Ochtend',
          version: 3,
          versionCount: 3,
          stepCount: 7,
          createdAt: '2026-10-01T07:00:00.000Z',
          updatedAt: '2026-10-02T07:00:00.000Z',
          names: ['schooldagen'],
        },
        {
          id: 'r2',
          title: null,
          version: 1,
          versionCount: 1,
          stepCount: null,
          createdAt: '2026-10-01T07:00:00.000Z',
          updatedAt: '2026-10-01T07:00:00.000Z',
          names: [],
        },
      ],
    });
  });

  it('tells login, unknown child and failures apart, and refuses a malformed answer', async () => {
    const as = (res: Response) => fetchRoutineList(CHILD, fake(res) as unknown as typeof fetch);
    expect(await as(json(401, {}))).toBe('login-required');
    expect(await as(json(404, {}))).toBe('not-found');
    expect(await as(json(500, {}))).toBe('failed');
    expect(await as(json(200, { routines: [{ id: 1 }] }))).toBe('failed');
  });
});

describe('duplicateRoutine and deleteRoutine', () => {
  it('duplicates and answers the new routine ID', async () => {
    const f = fake(json(201, { id: 'new', version: 1 }));
    expect(await duplicateRoutine(CHILD, R, f as unknown as typeof fetch)).toEqual({ id: 'new' });
    expect(f.mock.calls[0]?.[0]).toBe(`/v1/children/c1/routines/${R}/duplicates`);
    expect(f.mock.calls[0]?.[1]?.method).toBe('POST');
  });

  it('sends no JSON content type on the bodyless duplicate (Fastify answers 400 to one)', async () => {
    const f = fake(json(201, { id: 'new', version: 1 }));
    await duplicateRoutine(CHILD, R, f as unknown as typeof fetch);
    const init = f.mock.calls[0]?.[1];
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).has('content-type')).toBe(false);
    expect(new Headers(init?.headers).get('accept')).toBe('application/json');
  });

  it('deletes', async () => {
    const f = fake(new Response(null, { status: 204 }));
    expect(await deleteRoutine(CHILD, R, f as unknown as typeof fetch)).toBe('deleted');
    expect(f.mock.calls[0]?.[1]?.method).toBe('DELETE');
    expect(await deleteRoutine(CHILD, R, fake(json(500, {})) as unknown as typeof fetch)).toBe(
      'failed',
    );
  });
});

describe('consent to the current wording', () => {
  it('tells a missing consent apart on duplicate, restore and naming', async () => {
    const res = () => json(403, { error: 'consent-required' });
    const f = () => fake(res()) as unknown as typeof fetch;
    expect(await duplicateRoutine(CHILD, R, f())).toBe('consent-required');
    expect(await restoreVersion(CHILD, R, 1, 2, f())).toBe('consent-required');
    expect(await setSnapshotName(CHILD, R, 1, 'x', f())).toBe('consent-required');
  });
});

describe('fetchHistory', () => {
  it('reads every version with its name', async () => {
    const f = fake(
      json(200, {
        title: 'Ochtend',
        versions: [
          { version: 2, savedAt: '2026-10-02T07:00:00.000Z', stepCount: 7, name: null },
          { version: 1, savedAt: '2026-10-01T07:00:00.000Z', stepCount: 6, name: 'vakantie' },
        ],
      }),
    );
    expect(await fetchHistory(CHILD, R, f as unknown as typeof fetch)).toEqual({
      title: 'Ochtend',
      versions: [
        { version: 2, savedAt: '2026-10-02T07:00:00.000Z', stepCount: 7, name: null },
        { version: 1, savedAt: '2026-10-01T07:00:00.000Z', stepCount: 6, name: 'vakantie' },
      ],
    });
    expect(f.mock.calls[0]?.[0]).toBe(`/v1/children/c1/routines/${R}/versions`);
  });
});

describe('restoreVersion', () => {
  it('restores on the latest version and answers the new version', async () => {
    const f = fake(json(201, { version: 3, restoredFrom: 1 }));
    expect(await restoreVersion(CHILD, R, 1, 2, f as unknown as typeof fetch)).toEqual({
      version: 3,
    });
    expect(f.mock.calls[0]?.[0]).toBe(`/v1/children/c1/routines/${R}/versions/1/restore`);
    expect(f.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ baseVersion: 2 }));
  });

  it('answers a conflict', async () => {
    const f = fake(json(409, { error: 'version-conflict', version: 4 }));
    expect(await restoreVersion(CHILD, R, 1, 2, f as unknown as typeof fetch)).toBe('conflict');
  });
});

describe('setSnapshotName and clearSnapshotName', () => {
  it('names a version', async () => {
    const f = fake(json(200, { version: 1, name: 'vakantie' }));
    expect(await setSnapshotName(CHILD, R, 1, 'vakantie', f as unknown as typeof fetch)).toBe(
      'saved',
    );
    expect(f.mock.calls[0]?.[0]).toBe(`/v1/children/c1/routines/${R}/versions/1/name`);
    expect(f.mock.calls[0]?.[1]?.method).toBe('PUT');
    expect(f.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ name: 'vakantie' }));
  });

  it('tells a taken and an invalid name apart', async () => {
    const as = (res: Response) =>
      setSnapshotName(CHILD, R, 1, 'x', fake(res) as unknown as typeof fetch);
    expect(await as(json(409, { error: 'snapshot-name-taken' }))).toBe('name-taken');
    expect(await as(json(400, { error: 'invalid-name' }))).toBe('invalid');
    expect(await as(json(500, {}))).toBe('failed');
  });

  it('removes a name', async () => {
    const f = fake(new Response(null, { status: 204 }));
    expect(await clearSnapshotName(CHILD, R, 1, f as unknown as typeof fetch)).toBe('saved');
    expect(f.mock.calls[0]?.[1]?.method).toBe('DELETE');
  });
});
