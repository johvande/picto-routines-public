import { defineConfig, devices } from '@playwright/test';

// End-to-end tests of the web app (DoD 8, A11Y-01, PLT-03). Vite serves the app; every API
// call is answered by route fakes in the test (e2e/fake-api.ts), so no API, model or outside
// network is involved. Chromium and WebKit, each at a phone and a desktop viewport.

const PORT = 5174;
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: false };
const desktop = { viewport: { width: 1280, height: 800 } };

export default defineConfig({
  testDir: 'e2e',
  // Hits the composed staging stack (playwright.staging.config.ts), not the Vite dev server.
  testIgnore: '**/staging-smoke.spec.ts',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'nl-BE',
    trace: 'retain-on-failure',
    // The app registers a service worker (S-25). The route fakes answer page requests; a
    // spec that tests offline use turns it on for itself (routine-export.spec.ts).
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'chromium-phone', use: { ...devices['Desktop Chrome'], ...phone } },
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'], ...desktop } },
    { name: 'webkit-phone', use: { ...devices['Desktop Safari'], ...phone } },
    { name: 'webkit-desktop', use: { ...devices['Desktop Safari'], ...desktop } },
  ],
  webServer: {
    command: `pnpm exec vite --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env['CI'],
    timeout: 60_000,
  },
});
