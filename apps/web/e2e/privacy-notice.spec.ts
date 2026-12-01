import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fakeApi } from './fake-api';

// The privacy notice (SEC-5): readable logged out, reached from the login page and the menu,
// with no axe violations.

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
const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('logged out: the login page links to the privacy notice, which reads without login', async ({
  page,
}) => {
  await fakeApi(page, { session: 'out' });
  await page.goto('/login');
  await page.getByRole('link', { name: t('auth.login.privacy') }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(
    page.getByRole('heading', { level: 1, name: t('privacyNotice.title') }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(5);
  await expect(page).toHaveTitle(new RegExp(t('documentTitle.privacyNotice')));
});

test('logged in: the menu opens the privacy notice', async ({ page }) => {
  await fakeApi(page);
  await page.goto('/children');
  await page.getByRole('button', { name: t('topbar.menu') }).click();
  await page.getByRole('menuitem', { name: t('nav.privacy'), exact: true }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(
    page.getByRole('heading', { level: 1, name: t('privacyNotice.title') }),
  ).toBeVisible();
});

test('axe: /privacy', async ({ page }) => {
  await fakeApi(page, { session: 'out' });
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
});
