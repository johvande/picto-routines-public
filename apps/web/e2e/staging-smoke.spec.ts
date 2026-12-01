import { expect, test } from '@playwright/test';

// The composed stack (nginx + API), not the Vite dev server. Run with
// playwright.staging.config.ts after scripts/staging-up.sh.

test('asks for basic auth before the app', async ({ playwright, baseURL }) => {
  const bare = await playwright.request.newContext({
    baseURL,
    httpCredentials: { username: 'picto', password: 'wrong-password' },
  });
  const res = await bare.get('/');
  expect(res.status()).toBe(401);
  expect(res.headers()['www-authenticate']).toContain('Basic');
  await bare.dispose();
});

test('serves the PWA shell, manifest and service worker on this origin', async ({ page }) => {
  await page.goto('/');
  // Logged out, `/` is the login (design 6.4).
  await expect(page.getByRole('heading', { level: 1, name: 'Inloggen' })).toBeVisible();

  const manifest = await page.request.get('/manifest.webmanifest');
  expect(manifest.ok()).toBe(true);
  expect(manifest.headers()['content-type']).toContain('application/manifest+json');
  expect(await manifest.json()).toMatchObject({
    start_url: '/',
    scope: '/',
    display: 'standalone',
  });

  const worker = await page.request.get('/sw.js');
  expect(worker.ok()).toBe(true);
  const source = await worker.text();
  expect(source).toContain("startsWith('/v1/')");
  expect(source).not.toMatch(/https?:\/\//);

  await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active !== null);
});

test('routes /login in the built app and calls the API on the same origin', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Inloggen' })).toBeVisible();
  await expect(page.getByLabel('E-mailadres')).toBeVisible();

  const me = await page.request.get('/v1/auth/me');
  expect(me.status()).toBe(200);
  expect(await me.json()).toEqual({ user: null });
  expect(new URL(me.url()).origin).toBe(new URL(page.url()).origin);
});
