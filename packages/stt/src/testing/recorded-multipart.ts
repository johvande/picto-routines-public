// A fetch stand-in for STT adapters: answers from a fixture and records the multipart form
// that was sent, so no request ever leaves the process (ADR-0082 point 5).

export interface RecordedSttCall {
  url: string;
  method: string;
  redirect: RequestInit['redirect'];
  /** Text fields of the form. */
  fields: Record<string, string>;
  /** The `file` field. */
  file: { name: string; type: string; bytes: Uint8Array } | undefined;
}

export interface SttFixtureReply {
  status?: number;
  /** Serialised with JSON.stringify unless it is already a string. */
  body: unknown;
}

export function recordedMultipartFetch(
  reply: SttFixtureReply | ((call: RecordedSttCall) => SttFixtureReply),
): { fetch: typeof fetch; calls: RecordedSttCall[] } {
  const calls: RecordedSttCall[] = [];
  const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const fields: Record<string, string> = {};
    let file: RecordedSttCall['file'];
    if (init?.body instanceof FormData) {
      for (const [name, value] of init.body.entries()) {
        if (typeof value === 'string') fields[name] = value;
        else if (name === 'file') {
          file = {
            name: value.name,
            type: value.type,
            bytes: new Uint8Array(await value.arrayBuffer()),
          };
        }
      }
    }
    const call: RecordedSttCall = {
      url: input instanceof Request ? input.url : String(input),
      method: init?.method ?? 'GET',
      redirect: init?.redirect,
      fields,
      file,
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
