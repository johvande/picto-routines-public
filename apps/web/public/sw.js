// Service worker of the picto-routines PWA (S-25, PLT-01, OFF-01), written by hand: no build
// plugin. It does two things:
// 1. Keeps the app shell (index.html and the built assets), so the app opens offline once it
//    was opened online. Pages are fetched from the network first, so a new release shows as
//    soon as there is a network; every page is kept as the one index entry `/` (the app is a
//    single-page app). Each page load drops the shell files the new index no longer names
//    (directly, or through its stylesheets: the font files), so old releases do not fill the
//    storage the saved PDFs need. Built files (`/assets/`, hashed, never changed) come from
//    the cache first; other files from the network first.
// 2. Serves the PDFs the parent saved on this device (`/saved-pdfs/<id>.pdf`, written by the
//    page into SAVED_PDFS_CACHE), so they open in the browser's PDF viewer and print offline.
// API answers (`/v1/`) are never cached: they hold routines, photos and signed URLs. Logout
// deletes SAVED_PDFS_CACHE (apps/web/src/features/auth/auth-api.ts). Nothing here sends data.

/* global self, caches -- the service worker scope */

const SHELL_CACHE = 'picto-shell-v2';
// Also in src/features/saved/saved-pdfs.ts: keep the two in step.
const SAVED_PDFS_CACHE = 'picto-saved-pdfs-v1';
const KNOWN_CACHES = [SHELL_CACHE, SAVED_PDFS_CACHE];
const ALWAYS_KEPT = ['/', '/manifest.webmanifest', '/icon.svg'];

/** The built files (`/assets/...`) an index.html names. */
const assetsOf = (html) => [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);

/** The built files a stylesheet names with `url(/assets/...)`, such as the Inter fonts. */
const cssAssetsOf = (css) =>
  [...css.matchAll(/url\(\s*['"]?(\/assets\/[^'")\s]+)['"]?\s*\)/g)].map((m) => m[1]);

/**
 * A built file of the shell, from the cache or else the network (then cached). A fresh
 * request, with the basic-auth header the page already has: cache.add drops that header and
 * the staging gate would answer 401. Undefined when it cannot be had.
 */
async function shellFile(cache, url) {
  const hit = await cache.match(url);
  if (hit) return hit;
  const res = await fetch(url, { credentials: 'include' }).catch(() => undefined);
  if (!res?.ok) return undefined;
  await cache.put(url, res.clone());
  return res;
}

/**
 * Every built file the index needs: the files it names and the files its stylesheets name.
 * Reads (and so caches) each stylesheet. Undefined when a stylesheet cannot be read, so the
 * caller does not drop files it may still need.
 */
async function shellAssets(cache, html) {
  const named = assetsOf(html);
  const all = new Set(named);
  for (const url of named.filter((u) => u.endsWith('.css'))) {
    const css = await shellFile(cache, url);
    if (!css) return undefined;
    for (const ref of cssAssetsOf(await css.text())) all.add(ref);
  }
  return [...all];
}

/**
 * Stores the index and drops every shell entry it does not need (see shellAssets). Runs
 * before the page gets its index, so nothing the page then loads is dropped. On a new
 * release this fetches the new stylesheets first, once. Returns the needed files.
 */
async function keepIndex(cache, res) {
  const html = await res.clone().text();
  await cache.put('/', res);
  const assets = await shellAssets(cache, html);
  if (!assets) return assetsOf(html);
  const keep = new Set([...ALWAYS_KEPT, ...assets]);
  for (const request of await cache.keys()) {
    if (!keep.has(new URL(request.url).pathname)) await cache.delete(request);
  }
  return assets;
}

/** index.html and the built files it and its stylesheets name, cached at install. */
async function cacheShell() {
  const cache = await caches.open(SHELL_CACHE);
  const res = await fetch('/', { cache: 'no-store', credentials: 'include' });
  if (!res.ok) return;
  const assets = await keepIndex(cache, res);
  await Promise.all([
    // Built files are hashed and never change: a cached copy is the right one.
    ...assets.map((url) => shellFile(cache, url)),
    // These keep their names across releases, so they are fetched again.
    ...['/manifest.webmanifest', '/icon.svg'].map(async (url) => {
      const file = await fetch(url, { credentials: 'include' }).catch(() => undefined);
      if (file?.ok) await cache.put(url, file);
    }),
  ]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    cacheShell()
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names.filter((name) => !KNOWN_CACHES.includes(name)).map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/** A saved PDF, from this device only: offline or online, never from the network. */
async function savedPdf(request) {
  const cache = await caches.open(SAVED_PDFS_CACHE);
  const hit = await cache.match(request.url.split('?')[0]);
  return hit ?? new Response('', { status: 404, headers: { 'cache-control': 'no-store' } });
}

/** A page: network first, kept as `/`; offline, the cached index. */
async function page(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    // Past the browser HTTP cache too, so a page never gets a stale index.html.
    const res = await fetch(request, { cache: 'no-store', credentials: 'include' });
    if (res.ok && (res.type === 'basic' || res.type === 'default')) {
      await keepIndex(cache, res.clone());
    }
    return res;
  } catch (error) {
    const index = await cache.match('/');
    if (index) return index;
    throw error;
  }
}

/** A built file: the cache first (an old open page still finds its files after a release). */
async function asset(request) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request, { credentials: 'include' });
  if (res.ok) await cache.put(request, res.clone());
  return res;
}

/** Any other file: network first, the shell cache when offline. */
async function file(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await fetch(request, { credentials: 'include' });
    if (res.ok && (res.type === 'basic' || res.type === 'default')) {
      await cache.put(request, res.clone());
    }
    return res;
  } catch (error) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/v1/')) return;
  if (url.pathname.startsWith('/saved-pdfs/')) {
    event.respondWith(savedPdf(request));
    return;
  }
  if (request.mode === 'navigate') event.respondWith(page(request));
  else if (url.pathname.startsWith('/assets/')) event.respondWith(asset(request));
  else event.respondWith(file(request));
});
