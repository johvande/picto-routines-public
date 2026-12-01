import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { allowTestServer, recordedConnects } from '../testing/network-allow.js';
import { EmbeddingConfigError, EmbeddingProviderError } from './errors.js';
import {
  createSelfHostedEmbedder,
  embedderFromEnv,
  type EmbeddingsTransport,
  type HostResolver,
  type TransportRequest,
} from './self-hosted.js';

interface Call {
  url: string;
  address: string;
  body: { model: string; input: string[] };
}

const json = (payload: unknown, status = 200) => ({
  status,
  json: async () => payload,
  discard: async () => undefined,
});

/** A fake OpenAI-compatible server: answers each input with `vectorFor(text)`. */
function fakeServer(vectorFor: (text: string, i: number) => number[] = (_t, i) => [1, i + 1]) {
  const calls: Call[] = [];
  const transport: EmbeddingsTransport = async (req) => {
    const body = JSON.parse(req.body) as Call['body'];
    calls.push({ url: req.url.href, address: req.address, body });
    const data = body.input.map((text, index) => ({ index, embedding: vectorFor(text, index) }));
    return json({ model: body.model, data });
  };
  return { calls, transport };
}

const respond =
  (payload: unknown, status = 200): EmbeddingsTransport =>
  async () =>
    json(payload, status);

/** A resolver that answers from a fixed table and records the names it was asked. */
function resolverFor(table: Record<string, string[] | (() => string[])>) {
  const asked: string[] = [];
  const resolve: HostResolver = async (hostname) => {
    asked.push(hostname);
    const entry = table[hostname];
    const list = typeof entry === 'function' ? entry() : entry;
    if (!list) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    return list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  return { asked, resolve };
}

const LOCAL = 'http://127.0.0.1:51435';

/** A real HTTP server on 127.0.0.1 that the network guard lets this test reach. */
async function localServer(handler: http.RequestListener) {
  const requests: { host: string | undefined; url: string | undefined }[] = [];
  const server = http.createServer((req, res) => {
    requests.push({ host: req.headers.host, url: req.url });
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const release = allowTestServer(port);
  const close = async () => {
    release();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  servers.push(close);
  return { port, requests };
}
const servers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((close) => close()));
});

/** Answers every embeddings request with one 2-dimensional vector per input. */
const embeddingsHandler: http.RequestListener = (req, res) => {
  let raw = '';
  req.on('data', (chunk: Buffer) => (raw += chunk.toString('utf8')));
  req.on('end', () => {
    const { input } = JSON.parse(raw) as { input: string[] };
    const data = input.map((_t, index) => ({ index, embedding: [1, index + 1] }));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ data }));
  });
};

const connectsTo = (port: number) => recordedConnects().filter((c) => c.port === port);

describe('self-hosted embedder', () => {
  it('posts model and input to /v1/embeddings, with or without /v1 in the base URL', async () => {
    for (const baseUrl of [LOCAL, `${LOCAL}/`, `${LOCAL}/v1`, `${LOCAL}/v1/`]) {
      const server = fakeServer();
      const embedder = createSelfHostedEmbedder({
        baseUrl,
        model: 'm1',
        transport: server.transport,
      });
      expect(await embedder.embed(['a', 'b'])).toEqual([
        [1, 1],
        [1, 2],
      ]);
      expect(server.calls).toEqual([
        {
          url: `${LOCAL}/v1/embeddings`,
          address: '127.0.0.1',
          body: { model: 'm1', input: ['a', 'b'] },
        },
      ]);
    }
  });

  it('records the model ID and EU region', () => {
    const embedder = createSelfHostedEmbedder({ baseUrl: LOCAL, model: ' m1 ' });
    expect(embedder.modelId()).toBe('m1');
    expect(embedder.region).toBe('eu');
    expect(embedder.id).toBe('self-hosted');
  });

  it('orders vectors by the index field the server returns', async () => {
    const transport = respond({
      data: [
        { index: 1, embedding: [0, 1] },
        { index: 0, embedding: [1, 0] },
      ],
    });
    const embedder = createSelfHostedEmbedder({ baseUrl: LOCAL, model: 'm', transport });
    expect(await embedder.embed(['x', 'y'])).toEqual([
      [1, 0],
      [0, 1],
    ]);
  });

  it('splits input into batches of batchSize', async () => {
    const server = fakeServer();
    const embedder = createSelfHostedEmbedder({
      baseUrl: LOCAL,
      model: 'm',
      batchSize: 2,
      transport: server.transport,
    });
    const vectors = await embedder.embed(['a', 'b', 'c']);
    expect(vectors).toHaveLength(3);
    expect(server.calls.map((c) => c.body.input)).toEqual([['a', 'b'], ['c']]);
  });

  it('makes no call for an empty input list', async () => {
    const server = fakeServer();
    const embedder = createSelfHostedEmbedder({
      baseUrl: LOCAL,
      model: 'm',
      transport: server.transport,
    });
    expect(await embedder.embed([])).toEqual([]);
    expect(server.calls).toEqual([]);
  });

  it.each([
    ['too few vectors', { data: [{ index: 0, embedding: [1, 0] }] }],
    ['no data', { model: 'm' }],
    [
      'mixed dimensions',
      {
        data: [
          { index: 0, embedding: [1, 0] },
          { index: 1, embedding: [1, 0, 0] },
        ],
      },
    ],
    [
      'a non-number',
      {
        data: [
          { index: 0, embedding: [1, 'x'] },
          { index: 1, embedding: [1, 0] },
        ],
      },
    ],
    [
      'a zero vector',
      {
        data: [
          { index: 0, embedding: [0, 0] },
          { index: 1, embedding: [1, 0] },
        ],
      },
    ],
    [
      'a duplicate index',
      {
        data: [
          { index: 0, embedding: [1, 0] },
          { index: 0, embedding: [1, 0] },
        ],
      },
    ],
    [
      'an empty vector',
      {
        data: [
          { index: 0, embedding: [] },
          { index: 1, embedding: [] },
        ],
      },
    ],
    [
      'an item that throws a TypeError when read',
      {
        data: [
          {
            get index(): number {
              throw new TypeError('malformed');
            },
          },
          { index: 1, embedding: [1, 0] },
        ],
      },
    ],
  ])('refuses a response with %s', async (_name, payload) => {
    const embedder = createSelfHostedEmbedder({
      baseUrl: LOCAL,
      model: 'm',
      transport: respond(payload),
    });
    await expect(embedder.embed(['x', 'y'])).rejects.toMatchObject({
      name: 'EmbeddingProviderError',
      code: 'bad-response',
    });
  });

  it('turns HTTP errors into http-error without reading the body', async () => {
    let bodyRead = false;
    let discarded = false;
    const transport: EmbeddingsTransport = async () => ({
      status: 500,
      json: async () => {
        bodyRead = true;
        return {};
      },
      discard: async () => {
        discarded = true;
      },
    });
    const embedder = createSelfHostedEmbedder({ baseUrl: LOCAL, model: 'm', transport });
    const error = await embedder.embed(['secret label']).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmbeddingProviderError);
    expect(error).toMatchObject({ code: 'http-error', status: 500 });
    expect((error as Error).message).not.toContain('secret');
    expect(bodyRead).toBe(false);
    expect(discarded).toBe(true);
  });

  it('turns a failed connection into unavailable', async () => {
    const transport: EmbeddingsTransport = async () => {
      throw new Error('connect ECONNREFUSED');
    };
    const embedder = createSelfHostedEmbedder({ baseUrl: LOCAL, model: 'm', transport });
    await expect(embedder.embed(['x'])).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('turns a timeout into timeout', async () => {
    const transport: EmbeddingsTransport = (req) =>
      new Promise((_resolve, reject) => {
        req.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const embedder = createSelfHostedEmbedder({
      baseUrl: LOCAL,
      model: 'm',
      timeoutMs: 5,
      transport,
    });
    await expect(embedder.embed(['x'])).rejects.toMatchObject({ code: 'timeout' });
  });

  it('reports a request the caller aborts as unavailable, while connecting or reading', async () => {
    const hang = (req: TransportRequest) =>
      new Promise<never>((_resolve, reject) => {
        req.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const whileConnecting = createSelfHostedEmbedder({
      baseUrl: LOCAL,
      model: 'm',
      transport: hang,
    });
    const first = new AbortController();
    const connecting = whileConnecting.embed(['x'], { signal: first.signal });
    first.abort();
    await expect(connecting).rejects.toMatchObject({ code: 'unavailable' });

    const whileReading = createSelfHostedEmbedder({
      baseUrl: LOCAL,
      model: 'm',
      transport: async (req) => ({
        status: 200,
        json: () => hang(req),
        discard: async () => undefined,
      }),
    });
    const second = new AbortController();
    const reading = whileReading.embed(['x'], { signal: second.signal });
    await new Promise((resolve) => setTimeout(resolve, 0));
    second.abort();
    await expect(reading).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('fails with a clear error when no model is configured, only when used', async () => {
    const server = fakeServer();
    for (const model of [undefined, '', '   ']) {
      const embedder = createSelfHostedEmbedder({
        baseUrl: LOCAL,
        model,
        transport: server.transport,
      });
      expect(() => embedder.modelId()).toThrow(EmbeddingConfigError);
      expect(() => embedder.modelId()).toThrow(/PICTO_EMBEDDINGS_MODEL/);
      await expect(embedder.embed(['x'])).rejects.toThrow(/PICTO_EMBEDDINGS_MODEL/);
    }
    expect(server.calls).toEqual([]);
  });

  it.each([
    'https://api.openai.com',
    'http://embeddings.example.org',
    'http://8.8.8.8:11434',
    'http://169.254.169.254',
    'http://0.0.0.0:11434',
    'http://[2001:4860::1]:11434',
    'http://[fcd::1]:11434',
    'http://[fd::1]:11434',
    'http://[fe80::1]:11434',
    'http://[::]:11434',
    'http://[ff02::1]:11434',
    'http://[::ffff:127.0.0.1]:11434',
    'http://[::ffff:169.254.169.254]:11434',
    'http://user:pass@127.0.0.1:51435',
    'ftp://127.0.0.1:51435',
    'not a url',
  ])('refuses the non-local or unsafe endpoint %s', (baseUrl) => {
    expect(() => createSelfHostedEmbedder({ baseUrl, model: 'm' })).toThrow(EmbeddingConfigError);
  });

  it('never puts the base URL in the refusal message', () => {
    expect(() =>
      createSelfHostedEmbedder({ baseUrl: 'http://user:pass@127.0.0.1:1', model: 'm' }),
    ).toThrow(expect.objectContaining({ message: expect.not.stringContaining('pass') }));
  });

  it.each([
    'http://127.0.0.1:51435',
    'http://localhost:51435',
    'http://[::1]:51435',
    'http://[fd12:3456::1]:8080',
    'http://[fc00::5]:8080',
    'http://10.1.2.3:8080',
    'http://172.20.0.5:8080',
    'http://192.168.1.10:8080',
    'http://embeddings:11434',
    'https://embeddings:11434',
  ])('accepts the local endpoint %s', (baseUrl) => {
    expect(() => createSelfHostedEmbedder({ baseUrl, model: 'm' })).not.toThrow();
  });

  it('refuses Ollama cloud models (-cloud and :cloud), which leave this host', () => {
    for (const model of ['some-embed-cloud', 'Some:Tag-CLOUD', 'model:cloud', 'Model:Cloud']) {
      expect(() => createSelfHostedEmbedder({ baseUrl: LOCAL, model })).toThrow(
        EmbeddingConfigError,
      );
    }
  });

  it('reads PICTO_EMBEDDINGS_BASE_URL and PICTO_EMBEDDINGS_MODEL from the env', async () => {
    expect(() => embedderFromEnv({})).toThrow(/PICTO_EMBEDDINGS_BASE_URL/);
    const server = fakeServer();
    const embedder = embedderFromEnv(
      { PICTO_EMBEDDINGS_BASE_URL: LOCAL, PICTO_EMBEDDINGS_MODEL: 'm2' },
      { transport: server.transport },
    );
    expect(embedder.modelId()).toBe('m2');
    await embedder.embed(['x']);
    expect(server.calls[0]?.body.model).toBe('m2');
    const unset = embedderFromEnv({ PICTO_EMBEDDINGS_BASE_URL: LOCAL, PICTO_EMBEDDINGS_MODEL: '' });
    expect(() => unset.modelId()).toThrow(/PICTO_EMBEDDINGS_MODEL/);
  });
});

describe('self-hosted embedder: host names are resolved and pinned on every request', () => {
  it('refuses http://metadata that resolves to 169.254.169.254, without connecting', async () => {
    const { resolve } = resolverFor({ metadata: ['169.254.169.254'] });
    const server = fakeServer();
    const embedder = createSelfHostedEmbedder({
      baseUrl: 'http://metadata',
      model: 'm',
      resolve,
      transport: server.transport,
    });
    const error = await embedder.embed(['x']).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmbeddingProviderError);
    expect(error).toMatchObject({ code: 'endpoint-refused' });
    expect((error as Error).message).not.toContain('metadata');
    expect(server.calls).toEqual([]);
  });

  it.each([
    [['192.168.1.5', '8.8.8.8']],
    [['8.8.8.8', '192.168.1.5']],
    [['127.0.0.1', '2001:4860::1']],
  ])('refuses a name that resolves to a private and a public address (%j)', async (addresses) => {
    const { resolve } = resolverFor({ embeddings: addresses });
    const server = fakeServer();
    const embedder = createSelfHostedEmbedder({
      baseUrl: 'http://embeddings:11434',
      model: 'm',
      resolve,
      transport: server.transport,
    });
    await expect(embedder.embed(['x'])).rejects.toMatchObject({ code: 'endpoint-refused' });
    expect(server.calls).toEqual([]);
  });

  it.each([
    '169.254.1.1',
    'fe80::1',
    '0.0.0.0',
    '::',
    '224.0.0.1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::127.0.0.1',
    '8.8.8.8',
    'not-an-ip',
  ])('refuses a name that resolves to %s', async (address) => {
    const { resolve } = resolverFor({ embeddings: [address] });
    const server = fakeServer();
    const embedder = createSelfHostedEmbedder({
      baseUrl: 'http://embeddings:11434',
      model: 'm',
      resolve,
      transport: server.transport,
    });
    await expect(embedder.embed(['x'])).rejects.toMatchObject({ code: 'endpoint-refused' });
    expect(server.calls).toEqual([]);
  });

  it('accepts a name that resolves only to private or loopback addresses', async () => {
    const { resolve } = resolverFor({
      embeddings: ['10.0.0.7', '172.16.0.1', '192.168.0.2', 'fd00::7', '::1', '127.0.0.2'],
    });
    const server = fakeServer();
    const embedder = createSelfHostedEmbedder({
      baseUrl: 'http://embeddings:11434',
      model: 'm',
      resolve,
      transport: server.transport,
    });
    await embedder.embed(['x']);
    expect(server.calls.map((c) => c.address)).toEqual(['10.0.0.7']);
  });

  it('fails closed when the name does not resolve, resolves to nothing, or the resolver fails', async () => {
    const server = fakeServer();
    const resolvers: HostResolver[] = [
      resolverFor({}).resolve,
      resolverFor({ embeddings: [] }).resolve,
      async () => {
        throw new Error('resolver crashed');
      },
    ];
    for (const resolve of resolvers) {
      const embedder = createSelfHostedEmbedder({
        baseUrl: 'http://embeddings:11434',
        model: 'm',
        resolve,
        transport: server.transport,
      });
      await expect(embedder.embed(['x'])).rejects.toMatchObject({
        name: 'EmbeddingProviderError',
        code: 'unavailable',
      });
    }
    expect(server.calls).toEqual([]);
  });

  it('connects to exactly the checked 127.0.0.1, keeping the Host header', async () => {
    const { port, requests } = await localServer(embeddingsHandler);
    const { asked, resolve } = resolverFor({ embeddings: ['127.0.0.1'] });
    const embedder = createSelfHostedEmbedder({
      baseUrl: `http://embeddings:${port}`,
      model: 'm',
      resolve,
    });
    expect(await embedder.embed(['a', 'b'])).toEqual([
      [1, 1],
      [1, 2],
    ]);
    await embedder.embed(['c']);
    expect(asked).toEqual(['embeddings', 'embeddings']);
    expect(requests).toEqual([
      { host: `embeddings:${port}`, url: '/v1/embeddings' },
      { host: `embeddings:${port}`, url: '/v1/embeddings' },
    ]);
    expect(connectsTo(port).every((c) => c.host === '127.0.0.1')).toBe(true);
    expect(connectsTo(port).length).toBeGreaterThan(0);
  });

  it('cannot be rebound: one lookup per request, and a later public answer is refused', async () => {
    const { port, requests } = await localServer(embeddingsHandler);
    let lookups = 0;
    const { asked, resolve } = resolverFor({
      embeddings: () => (++lookups === 1 ? ['127.0.0.1'] : ['93.184.216.34']),
    });
    const embedder = createSelfHostedEmbedder({
      baseUrl: `http://embeddings:${port}`,
      model: 'm',
      resolve,
    });
    // The first request connects with the checked address; nothing looks the name up again
    // between the check and the connect (that lookup would have given the public address).
    await embedder.embed(['x']);
    expect(asked).toHaveLength(1);
    await expect(embedder.embed(['y'])).rejects.toMatchObject({ code: 'endpoint-refused' });
    expect(requests).toHaveLength(1);
    expect(recordedConnects().some((c) => c.host === '93.184.216.34')).toBe(false);
    expect(connectsTo(port).every((c) => c.host === '127.0.0.1')).toBe(true);
  });

  it('uses a literal IP as is, without a lookup, under the existing rules', async () => {
    const { port, requests } = await localServer(embeddingsHandler);
    const { asked, resolve } = resolverFor({});
    const embedder = createSelfHostedEmbedder({
      baseUrl: `http://127.0.0.1:${port}/v1`,
      model: 'm',
      resolve,
    });
    await embedder.embed(['x']);
    expect(asked).toEqual([]);
    expect(requests).toEqual([{ host: `127.0.0.1:${port}`, url: '/v1/embeddings' }]);
  });

  it('ignores a proxying global agent (NODE_USE_ENV_PROXY), so no proxy sees the labels', async () => {
    const target = await localServer(embeddingsHandler);
    const proxy = await localServer((_req, res) => res.end('{}'));
    const original = http.globalAgent;
    http.globalAgent = new http.Agent({
      proxyEnv: { HTTP_PROXY: `http://127.0.0.1:${proxy.port}` },
    } as http.AgentOptions);
    try {
      const embedder = createSelfHostedEmbedder({
        baseUrl: `http://127.0.0.1:${target.port}`,
        model: 'm',
      });
      await embedder.embed(['x']);
    } finally {
      http.globalAgent = original;
    }
    expect(proxy.requests).toEqual([]);
    expect(target.requests).toHaveLength(1);
  });

  it('does not follow redirects, so labels cannot be sent to another host', async () => {
    const target = await localServer(embeddingsHandler);
    const { port } = await localServer((_req, res) => {
      res.writeHead(307, { location: `http://127.0.0.1:${target.port}/v1/embeddings` });
      res.end();
    });
    const embedder = createSelfHostedEmbedder({ baseUrl: `http://127.0.0.1:${port}`, model: 'm' });
    await expect(embedder.embed(['x'])).rejects.toMatchObject({
      code: 'http-error',
      status: 307,
    });
    expect(target.requests).toEqual([]);
  });

  it('reads a JSON body from the real transport and turns a non-JSON body into bad-response', async () => {
    const { port } = await localServer((_req, res) => {
      res.end('not json {');
    });
    const embedder = createSelfHostedEmbedder({ baseUrl: `http://127.0.0.1:${port}`, model: 'm' });
    await expect(embedder.embed(['x'])).rejects.toMatchObject({ code: 'bad-response' });
  });

  it('turns a refused connection on the real transport into unavailable', async () => {
    const { port } = await localServer(embeddingsHandler);
    const embedder = createSelfHostedEmbedder({ baseUrl: `http://127.0.0.1:${port}`, model: 'm' });
    await Promise.all(servers.splice(0).map((close) => close()));
    await expect(embedder.embed(['x'])).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('has no option that skips the address check', () => {
    // PIC-05 forbids hosted embedders: the only knobs are the resolver and the transport,
    // and both run after the check, which needs every address to be local.
    const embedder = createSelfHostedEmbedder({
      baseUrl: 'http://embeddings',
      model: 'm',
      ...({ allowPublic: true, skipAddressCheck: true } as object),
      resolve: resolverFor({ embeddings: ['8.8.8.8'] }).resolve,
      transport: fakeServer().transport,
    });
    return expect(embedder.embed(['x'])).rejects.toMatchObject({ code: 'endpoint-refused' });
  });
});
