import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fakeApi } from './fake-api';

// The mailed login link (S-19) through main.tsx: the token sits in the fragment, main.tsx
// drops it from the address bar before the router starts, and the finish page still uses it.

const nl = (
  JSON.parse(
    readFileSync(new URL('../../../packages/i18n/messages/nl.json', import.meta.url), 'utf8'),
  ) as { messages: Record<string, string> }
).messages;
const t = (id: string): string => {
  const text = nl[id];
  if (text === undefined) throw new Error(`missing message ${id}`);
  return text;
};

test('a mailed link: no token in the address bar, the lookup and verify carry it', async ({
  page,
}) => {
  await fakeApi(page);
  const tokens: Record<string, unknown[]> = { lookup: [], verify: [] };
  await page.route('**/v1/auth/magic-link/lookup', (route) => {
    tokens['lookup']!.push((route.request().postDataJSON() as { token?: unknown }).token);
    return route.fulfill({ json: { email: 'ouder@example.org' } });
  });
  await page.route('**/v1/auth/magic-link/verify', (route) => {
    tokens['verify']!.push((route.request().postDataJSON() as { token?: unknown }).token);
    return route.fulfill({ json: {} });
  });

  await page.goto('/login/finish#token=t');
  await expect(page.getByRole('heading', { level: 1, name: t('auth.finish.title') })).toBeVisible();
  await expect(page.getByText('Deze link logt je in als ouder@example.org.')).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  expect(await page.evaluate(() => window.location.href)).not.toContain('token');
  // StrictMode runs the page's effect twice in dev: every lookup carries the token.
  expect([...new Set(tokens['lookup'])]).toEqual(['t']);
  // The link is used only on the button press (mail prefetchers follow links).
  expect(tokens['verify']).toEqual([]);

  await page.getByRole('button', { name: t('auth.finish.submit') }).click();
  await expect(page.getByRole('status')).toHaveText(t('auth.finish.done'));
  expect(tokens['verify']).toEqual(['t']);
});
