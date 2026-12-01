import { describe, expect, it } from 'vitest';
import { CREDITS_URL, fetchCredits, type Credit } from './credits-api';

const set: Credit = {
  setId: 'credit-set',
  setVersion: '2',
  name: 'Credit test set',
  licence: 'CC-BY-4.0',
  attribution: 'Pictograms by the test author',
  sourceUrl: 'https://example.org/set',
};

const respond =
  (status: number, body: unknown): typeof fetch =>
  () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('fetchCredits', () => {
  it('returns the sets from GET /v1/credits', async () => {
    let url: unknown;
    const fetchImpl: typeof fetch = (input) => {
      url = input;
      return respond(200, { sets: [set] })(input);
    };
    expect(await fetchCredits(fetchImpl)).toEqual([set]);
    expect(url).toBe(CREDITS_URL);
    expect(CREDITS_URL).toBe('/v1/credits');
  });

  it('drops a sourceUrl that is not http or https', async () => {
    const body = { sets: [{ ...set, sourceUrl: 'javascript:alert(1)' }] };
    const [credit] = await fetchCredits(respond(200, body));
    expect(credit).toEqual({ ...set, sourceUrl: undefined });
  });

  it('throws when the API answers with an error status', async () => {
    await expect(fetchCredits(respond(503, { error: 'credits-unavailable' }))).rejects.toThrow(
      /503/,
    );
  });

  it.each([
    ['no sets array', {}],
    ['a set without attribution', { sets: [{ ...set, attribution: undefined }] }],
    ['a set with a numeric name', { sets: [{ ...set, name: 3 }] }],
  ])('throws on a malformed body: %s', async (_name, body) => {
    await expect(fetchCredits(respond(200, body))).rejects.toThrow(/malformed/);
  });
});
