// PWA (S-25, PLT-01, OFF-01): registers the hand-written service worker (public/sw.js). It
// keeps the app shell and the PDFs saved on this device, so saved PDFs open and print without
// a network. Without service worker support (an old browser, an insecure origin) the app
// works as before, online only.

export const SERVICE_WORKER_URL = '/sw.js';

/** The part of `navigator.serviceWorker` used here. */
export interface ServiceWorkerContainerLike {
  register(url: string, options: { scope: string }): Promise<unknown>;
}

export async function registerServiceWorker(
  container: ServiceWorkerContainerLike | undefined,
): Promise<boolean> {
  if (!container) return false;
  try {
    await container.register(SERVICE_WORKER_URL, { scope: '/' });
    return true;
  } catch {
    return false;
  }
}
