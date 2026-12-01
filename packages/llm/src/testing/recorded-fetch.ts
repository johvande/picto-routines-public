// A fetch stand-in that answers from fixtures and records what was sent. Adapters get it
// injected in tests, so no request ever leaves the process (ADR-0082 point 5).

export interface RecordedCall {
  url: string;
  method: string;
  /** Header names in lower case. */
  headers: Record<string, string>;
  body: unknown;
}

export interface FixtureReply {
  status?: number;
  /** Serialised with JSON.stringify unless it is already a string. */
  body: unknown;
}

export interface RecordedFetch {
  fetch: typeof fetch;
  calls: RecordedCall[];
}

/** A resolver that answers every name with these addresses, so tests never use real DNS. */
export const fixedResolver =
  (...addresses: string[]) =>
  async (): Promise<{ address: string; family: number }[]> =>
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

export function recordedFetch(
  reply: FixtureReply | ((call: RecordedCall) => FixtureReply),
): RecordedFetch {
  const calls: RecordedCall[] = [];
  const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof init?.body === 'string' ? init.body : undefined;
    const call: RecordedCall = {
      url: input instanceof Request ? input.url : String(input),
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: raw === undefined ? undefined : JSON.parse(raw),
    };
    calls.push(call);
    init?.signal?.throwIfAborted();
    const r = typeof reply === 'function' ? reply(call) : reply;
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return new Response(text, {
      status: r.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetch: fakeFetch as typeof fetch, calls };
}
