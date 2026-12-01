import { defineConfig, devices } from '@playwright/test';

// Smoke against the composed staging stack (scripts/staging-up.sh). No Vite server:
// nginx serves the built PWA and proxies /v1. Basic auth is the staging default.
const baseURL = process.env['STAGING_BASE_URL'] ?? 'http://127.0.0.1:8080';
const authOff = process.env['STAGING_BASIC_AUTH'] === 'off';

const phone = { viewport: { width: 344, height: 882 }, hasTouch: true, isMobile: false };
const unfolded = { viewport: { width: 832, height: 900 }, hasTouch: true, isMobile: false };

export default defineConfig({
  testDir: 'e2e',
  testMatch: 'staging-smoke.spec.ts',
  forbidOnly: !!process.env['CI'],
  retries: 0,
  reporter: 'list',
  use: {
    baseURL,
    locale: 'nl-BE',
    trace: 'retain-on-failure',
    serviceWorkers: 'allow',
    ...(authOff
      ? {}
      : {
          httpCredentials: {
            username: process.env['STAGING_BASIC_AUTH_USER'] ?? 'picto',
            password: process.env['STAGING_BASIC_AUTH_PASSWORD'] ?? '',
          },
        }),
  },
  projects: [
    { name: 'folded', use: { ...devices['Desktop Chrome'], ...phone } },
    { name: 'unfolded', use: { ...devices['Desktop Chrome'], ...unfolded } },
  ],
});
