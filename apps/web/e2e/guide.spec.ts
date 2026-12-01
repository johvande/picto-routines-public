import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fakeApi } from './fake-api';

// The tips page (/guide): reached from the ☰ menu with and without a session, readable on a
// phone, and the short tips on the type screen keep the typed text.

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

async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

async function session(page: Page, loggedIn: boolean) {
  await fakeApi(page);
  await page.route('**/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        user: loggedIn ? { id: 'u1', email: 'ouder@example.org', emailVerified: true } : null,
      },
    }),
  );
}

test('logged out: the menu opens the tips page, which passes axe on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await session(page, false);
  await page.goto('/login');
  await page.getByRole('button', { name: t('topbar.menu') }).click();
  await page.getByRole('menuitem', { name: t('nav.guide') }).click();
  await expect(page).toHaveURL(/\/guide$/);
  await expect(page.getByRole('heading', { level: 1, name: t('guide.title') })).toBeVisible();
  await expect(page).toHaveTitle(new RegExp(t('documentTitle.guide')));
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(8);
  // No sideways scrolling on a phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expectNoAxeViolations(page);

  await page.getByRole('link', { name: t('guide.use.title') }).click();
  await expect(page).toHaveURL(/\/guide#guide-use$/);
  await expect(page.getByRole('heading', { name: t('guide.use.title') })).toBeInViewport();
});

test('a link straight to a section opens at that section', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await session(page, false);
  await page.goto('/guide#guide-use');
  await expect(page.getByRole('heading', { name: t('guide.use.title') })).toBeInViewport();
  await expect(
    page.getByRole('heading', { level: 1, name: t('guide.title') }),
  ).not.toBeInViewport();
});

test('logged in: the tips on the type screen open in place and keep the typed text', async ({
  page,
}) => {
  await session(page, true);
  await page.goto('/');
  const box = page.getByRole('textbox', { name: t('routines.editor.text') });
  await box.fill('opstaan, aankleden');
  const tip = page.getByText(t('type.tips.item1'));
  await expect(tip).toBeHidden();
  await page.getByText(t('type.tips.summary')).click();
  await expect(tip).toBeVisible();
  await expect(box).toHaveValue('opstaan, aankleden');
  await expectNoAxeViolations(page);
});
