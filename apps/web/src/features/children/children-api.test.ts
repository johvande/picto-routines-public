import { CHILD_CONSENT_WORDING_VERSION } from '@picto/i18n';
import { describe, expect, it } from 'vitest';
import {
  createChild,
  deleteChild,
  fetchChild,
  fetchChildren,
  giveConsent,
  NICKNAME_MAX_LENGTH,
  nicknameLength,
  type Child,
} from './children-api';

const lukas: Child = {
  id: '6f1c2b1e-2c1d-4c55-9a43-0e0f7a1b2c3d',
  nickname: 'Lukas',
  ageBand: '6-8',
  consent: { given: false, wordingVersion: CHILD_CONSENT_WORDING_VERSION },
};

interface Call {
  url: string;
  init: RequestInit | undefined;
}

function fakeFetch(status: number, body?: unknown) {
  const calls: Call[] = [];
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

describe('fetchChildren', () => {
  it('returns the children of the logged-in parent', async () => {
    const { impl, calls } = fakeFetch(200, { children: [lukas] });
    expect(await fetchChildren(impl)).toEqual([lukas]);
    expect(calls[0]?.url).toBe('/v1/children');
  });

  it('tells a missing login apart', async () => {
    expect(await fetchChildren(fakeFetch(401, { error: 'login-required' }).impl)).toBe(
      'login-required',
    );
  });

  it('throws on a malformed answer or a server error', async () => {
    await expect(fetchChildren(fakeFetch(200, { children: [{ id: 1 }] }).impl)).rejects.toThrow();
    await expect(
      fetchChildren(fakeFetch(200, { children: [{ ...lukas, ageBand: 'old' }] }).impl),
    ).rejects.toThrow();
    await expect(fetchChildren(fakeFetch(500).impl)).rejects.toThrow();
  });
});

describe('createChild', () => {
  it('posts the nickname and the age band only', async () => {
    const { impl, calls } = fakeFetch(201, { child: lukas });
    expect(await createChild({ nickname: 'Lukas', ageBand: '6-8' }, impl)).toEqual({
      child: lukas,
    });
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      nickname: 'Lukas',
      ageBand: '6-8',
    });
  });

  it('leaves out an empty age band', async () => {
    const { impl, calls } = fakeFetch(201, { child: { ...lukas, ageBand: null } });
    await createChild({ nickname: 'Lukas', ageBand: null }, impl);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ nickname: 'Lukas' });
  });

  it.each([
    [400, 'invalid'],
    [401, 'login-required'],
    [500, 'failed'],
  ])('maps HTTP %i to %s', async (status, result) => {
    expect(await createChild({ nickname: 'x', ageBand: null }, fakeFetch(status, {}).impl)).toBe(
      result,
    );
  });
});

describe('fetchChild', () => {
  it('returns the child, not-found or login-required', async () => {
    expect(await fetchChild(lukas.id, fakeFetch(200, { child: lukas }).impl)).toEqual(lukas);
    expect(await fetchChild(lukas.id, fakeFetch(404, {}).impl)).toBe('not-found');
    expect(await fetchChild(lukas.id, fakeFetch(401, {}).impl)).toBe('login-required');
  });

  it('encodes the ID into the path', async () => {
    const { impl, calls } = fakeFetch(404, {});
    await fetchChild('a/b', impl);
    expect(calls[0]?.url).toBe('/v1/children/a%2Fb');
  });
});

describe('deleteChild', () => {
  it('sends DELETE without a body', async () => {
    const { impl, calls } = fakeFetch(204);
    expect(await deleteChild(lukas.id, impl)).toBe('deleted');
    expect(calls[0]?.init?.method).toBe('DELETE');
    expect(calls[0]?.init?.body).toBeUndefined();
    expect(await deleteChild(lukas.id, fakeFetch(404, {}).impl)).toBe('not-found');
    expect(await deleteChild(lukas.id, fakeFetch(500, {}).impl)).toBe('failed');
  });
});

describe('giveConsent', () => {
  it.each(['nl', 'en'] as const)(
    'sends the version and the language (%s) of the wording the page shows',
    async (locale) => {
      const { impl, calls } = fakeFetch(201, {
        consent: { wordingVersion: CHILD_CONSENT_WORDING_VERSION, givenAt: '2026-11-01T10:00:00Z' },
      });
      expect(await giveConsent(lukas.id, locale, impl)).toBe('given');
      expect(calls[0]?.url).toBe(`/v1/children/${lukas.id}/consent`);
      expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
        wordingVersion: CHILD_CONSENT_WORDING_VERSION,
        locale,
      });
    },
  );

  it.each([
    [409, 'outdated'],
    [404, 'not-found'],
    [401, 'login-required'],
    [500, 'failed'],
  ])('maps HTTP %i to %s', async (status, result) => {
    expect(await giveConsent(lukas.id, 'nl', fakeFetch(status, {}).impl)).toBe(result);
  });

  it('reports a network failure as failed', async () => {
    const broken = (() => Promise.reject(new Error('offline'))) as typeof fetch;
    expect(await giveConsent(lukas.id, 'nl', broken)).toBe('failed');
  });
});

describe('nickname length (same count as the API: code points)', () => {
  const greek40 = 'Ζωή '.repeat(10); // 40 code points, ends in a space
  const cjk40 = '小明'.repeat(20);

  it('counts code points of the NFC, trimmed nickname', () => {
    expect(NICKNAME_MAX_LENGTH).toBe(40);
    expect(nicknameLength(cjk40)).toBe(40);
    expect(nicknameLength(`  ${cjk40}  `)).toBe(40);
    expect(nicknameLength('Zoë')).toBe(3);
    expect(nicknameLength('😀')).toBe(1);
  });

  it.each([
    ['40 CJK characters', cjk40],
    ['40 Greek characters', `${greek40.trim()}ά`],
  ])('sends %s', async (_label, nickname) => {
    expect(nicknameLength(nickname)).toBe(40);
    const { impl, calls } = fakeFetch(201, { child: { ...lukas, nickname } });
    expect(await createChild({ nickname, ageBand: null }, impl)).toEqual({
      child: { ...lukas, nickname },
    });
    expect(calls).toHaveLength(1);
  });

  it.each([
    ['41 CJK characters', `${cjk40}明`],
    ['41 Greek characters', `${greek40.trim()}άά`],
  ])('refuses %s as invalid without sending it', async (_label, nickname) => {
    expect(nicknameLength(nickname)).toBe(41);
    const { impl, calls } = fakeFetch(201, { child: lukas });
    expect(await createChild({ nickname, ageBand: null }, impl)).toBe('invalid');
    expect(calls).toEqual([]);
  });
});
