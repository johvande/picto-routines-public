import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SAVED_PDFS_CACHE } from '../features/saved/saved-pdfs';
import { SERVICE_WORKER_URL, registerServiceWorker } from './register';

// PWA (S-25, PLT-01, OFF-01): the hand-written service worker in public/sw.js and the manifest.

const publicFile = (name: string) =>
  readFileSync(new URL(`../../public/${name}`, import.meta.url), 'utf8');

describe('registerServiceWorker', () => {
  it('registers /sw.js for the whole app', async () => {
    const calls: { url: string; options: unknown }[] = [];
    const container = {
      register: async (url: string, options: unknown) => (calls.push({ url, options }), {}),
    };
    expect(await registerServiceWorker(container)).toBe(true);
    expect(calls).toEqual([{ url: SERVICE_WORKER_URL, options: { scope: '/' } }]);
    expect(SERVICE_WORKER_URL).toBe('/sw.js');
  });

  it('does nothing without service workers, and never throws', async () => {
    expect(await registerServiceWorker(undefined)).toBe(false);
    const failing = { register: () => Promise.reject(new Error('insecure origin')) };
    expect(await registerServiceWorker(failing)).toBe(false);
  });
});

describe('public/sw.js', () => {
  const sw = publicFile('sw.js');

  it('serves the saved PDFs from the cache the page writes', () => {
    expect(sw).toContain(`const SAVED_PDFS_CACHE = '${SAVED_PDFS_CACHE}';`);
    expect(sw).toContain("'/saved-pdfs/'");
  });

  it('never caches API answers: they hold routines, photos and signed URLs', () => {
    expect(sw).toMatch(/startsWith\('\/v1\/'\)\) return;/);
  });

  it('has no em-dash and no outside URL', () => {
    expect(sw).not.toContain(String.fromCodePoint(0x2014));
    expect(sw).not.toMatch(/https?:\/\//);
  });
});

describe('public/sw.js behaviour', () => {
  const ORIGIN = 'https://app.test';
  const html = (assets: string[]) =>
    `<html><head>${assets.map((a) => `<script src="${a}"></script>`).join('')}</head></html>`;

  /** Runs sw.js against an in-memory Cache Storage and a scripted network. */
  function worker(network: (url: string) => Response | 'offline') {
    const stores = new Map<string, Map<string, Response>>();
    const key = (r: string | { url: string }) =>
      new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname;
    const open = async (name: string) => {
      const store = stores.get(name) ?? new Map<string, Response>();
      stores.set(name, store);
      return {
        match: async (r: string | { url: string }) => store.get(key(r))?.clone(),
        put: async (r: string | { url: string }, res: Response) => void store.set(key(r), res),
        add: async (r: string) => void store.set(key(r), await fakeFetch(r)),
        delete: async (r: string | { url: string }) => store.delete(key(r)),
        keys: async () => [...store.keys()].map((p) => ({ url: ORIGIN + p })),
      };
    };
    const fetches: { path: string; init?: RequestInit }[] = [];
    const fakeFetch = async (r: string | { url: string }, init?: RequestInit) => {
      const path = new URL(typeof r === 'string' ? r : r.url, ORIGIN).pathname;
      fetches.push({ path, init });
      const out = network(path);
      if (out === 'offline') throw new TypeError('offline');
      return out;
    };
    const listeners = new Map<string, (event: unknown) => void>();
    const self = {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, fn),
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
    };
    const caches = {
      open,
      keys: async () => [...stores.keys()],
      delete: async (name: string) => stores.delete(name),
    };
    new Function('self', 'caches', 'fetch', publicFile('sw.js'))(self, caches, fakeFetch);
    const run = async (type: string, extra: Record<string, unknown> = {}) => {
      let waited: Promise<unknown> = Promise.resolve();
      let answer: Promise<Response> | undefined;
      listeners.get(type)?.({
        ...extra,
        waitUntil: (p: Promise<unknown>) => (waited = p),
        respondWith: (p: Promise<Response>) => (answer = p),
      });
      await waited;
      return answer;
    };
    const get = (path: string, mode = 'no-cors') =>
      run('fetch', { request: { method: 'GET', url: ORIGIN + path, mode } });
    const shell = () => [...(stores.get('picto-shell-v2')?.keys() ?? [])].sort();
    return { run, get, shell, stores, fetches };
  }
  const ok = (body: string) => new Response(body, { status: 200 });

  it('asks the network for a page past the browser HTTP cache', async () => {
    const sw = worker(() => ok(html([])));
    await sw.get('/saved', 'navigate');
    expect(sw.fetches.find((f) => f.path === '/saved')?.init).toEqual({
      cache: 'no-store',
      credentials: 'include',
    });
  });

  it('keeps every page under one index entry and only the files the current index names', async () => {
    let release = ['/assets/a-1.js'];
    const sw = worker((path) =>
      path === '/' || path.startsWith('/routines') || path.startsWith('/saved')
        ? ok(html(release))
        : ok(`file ${path}`),
    );
    await sw.run('install');
    await sw.run('activate');
    expect(sw.shell()).toEqual(['/', '/assets/a-1.js', '/icon.svg', '/manifest.webmanifest']);
    await sw.get('/routines/new?child=6f1c2b1e', 'navigate');
    await sw.get('/saved', 'navigate');
    expect(sw.shell()).toEqual(['/', '/assets/a-1.js', '/icon.svg', '/manifest.webmanifest']);
    // A new release: the next page load drops the old release's files.
    release = ['/assets/a-2.js'];
    await sw.get('/saved', 'navigate');
    expect(sw.shell()).toEqual(['/', '/icon.svg', '/manifest.webmanifest']);
    await sw.get('/assets/a-2.js');
    expect(sw.shell()).toContain('/assets/a-2.js');
  });

  // The Inter font files are named only by the CSS (url(/assets/…)), not by index.html.
  it('caches and keeps the files the shell CSS names, and drops them after a release', async () => {
    const page = (css: string, js: string) =>
      `<html><head><link rel="stylesheet" href="${css}"><script src="${js}"></script></head></html>`;
    let release = 1;
    const css = (n: number) =>
      `@font-face{src:url(/assets/inter-latin-${n}.woff2) format("woff2")}` +
      `@font-face{src:url("/assets/inter-greek-${n}.woff2")}.x{background:url('/assets/bg-${n}.svg')}`;
    const sw = worker((path) => {
      if (path === '/' || path === '/saved')
        return ok(page(`/assets/i-${release}.css`, `/assets/i-${release}.js`));
      if (path.endsWith('.css')) return ok(css(Number(/i-(\d+)/.exec(path)![1])));
      return ok(`file ${path}`);
    });
    const files = (n: number) => [
      `/assets/bg-${n}.svg`,
      `/assets/i-${n}.css`,
      `/assets/i-${n}.js`,
      `/assets/inter-greek-${n}.woff2`,
      `/assets/inter-latin-${n}.woff2`,
    ];
    await sw.run('install');
    expect(sw.shell()).toEqual(['/', ...files(1), '/icon.svg', '/manifest.webmanifest']);
    // A page load keeps them.
    await sw.get('/saved', 'navigate');
    expect(sw.shell()).toEqual(['/', ...files(1), '/icon.svg', '/manifest.webmanifest']);
    // A new release: the old CSS's fonts go, the new CSS stays (fetched once to read it).
    release = 2;
    await sw.get('/saved', 'navigate');
    expect(sw.shell()).toEqual(['/', '/assets/i-2.css', '/icon.svg', '/manifest.webmanifest']);
    await sw.get('/assets/inter-latin-2.woff2');
    expect(sw.shell()).toContain('/assets/inter-latin-2.woff2');
    await sw.get('/saved', 'navigate');
    expect(sw.shell()).toContain('/assets/inter-latin-2.woff2');
  });

  it('drops nothing when a CSS file of the new index cannot be read', async () => {
    let release = 1;
    const sw = worker((path) => {
      if (path === '/' || path === '/saved')
        return ok(`<link rel="stylesheet" href="/assets/i-${release}.css">`);
      if (path === '/assets/i-2.css') return new Response('', { status: 503 });
      if (path.endsWith('.css')) return ok('@font-face{src:url(/assets/f-1.woff2)}');
      return ok(`file ${path}`);
    });
    await sw.run('install');
    expect(sw.shell()).toContain('/assets/f-1.woff2');
    release = 2;
    await sw.get('/saved', 'navigate');
    expect(sw.shell()).toContain('/assets/f-1.woff2');
    expect(sw.shell()).toContain('/assets/i-1.css');
  });

  it('opens a page offline from the cached index, and drops the old cache version', async () => {
    let offline = false;
    const sw = worker((path) => (offline ? 'offline' : path === '/' ? ok(html([])) : ok(path)));
    sw.stores.set('picto-shell-v1', new Map([['/old', ok('old')]]));
    await sw.run('install');
    await sw.run('activate');
    expect(sw.stores.has('picto-shell-v1')).toBe(false);
    offline = true;
    const page = await sw.get('/saved', 'navigate');
    expect(await page?.text()).toBe(html([]));
  });

  it('serves a built file from the cache even when the network no longer has it', async () => {
    const sw = worker((path) =>
      path === '/' ? ok(html(['/assets/a-1.js'])) : new Response('gone', { status: 404 }),
    );
    await sw.run('install');
    sw.stores.get('picto-shell-v2')?.set('/assets/a-1.js', ok('cached'));
    expect(await (await sw.get('/assets/a-1.js'))?.text()).toBe('cached');
  });

  it('leaves API requests and other origins to the network, uncached', async () => {
    const sw = worker(() => ok('x'));
    expect(await sw.get('/v1/children')).toBeUndefined();
    expect(await sw.get('/v1/pdf-files/abc?e=1&s=2')).toBeUndefined();
    expect(sw.shell()).toEqual([]);
  });
});

describe('public/manifest.webmanifest', () => {
  const manifest = JSON.parse(publicFile('manifest.webmanifest')) as Record<string, unknown>;

  it('makes the app installable as a standalone PWA from the start page', () => {
    expect(manifest).toMatchObject({ start_url: '/', scope: '/', display: 'standalone' });
    expect(manifest['icons']).toEqual([
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ]);
    expect(publicFile('icon.svg')).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  });

  it('is linked from index.html with a theme colour', () => {
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(html).toContain(
      `<meta name="theme-color" content="${String(manifest['theme_color'])}" />`,
    );
  });
});
