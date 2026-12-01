import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fakeApi } from './fake-api';

// The top bar with its ☰ menu on every screen (web redesign story 1, design 6.1): keyboard
// use, the entries with, without and with an unknown session, logout, and axe with the menu
// closed and open.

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

/** Waits for the menu's fade and zoom to end, so axe sees the colours as they stay. */
async function settled(menu: Locator) {
  await menu.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
  );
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

test('logged in: keyboard opens the menu, arrows move, Escape closes, Kinderen opens /children', async ({
  page,
  browserName,
}) => {
  await session(page, true);
  // The children page: no text box that takes the first Tab, as the type screen on / does.
  const me = page.waitForResponse('**/v1/auth/me');
  await page.goto('/children');
  await me;
  const menuButton = page.getByRole('button', { name: t('topbar.menu') });
  await expect(page.getByRole('heading', { level: 1, name: t('nav.children') })).toBeVisible();
  await expectNoAxeViolations(page);

  // WebKit on macOS moves to buttons and links with Option+Tab only (Safari default).
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(tab);
  await expect(menuButton).toBeFocused();
  await page.keyboard.press('Enter');

  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText(
    [
      'nav.newRoutine',
      'nav.children',
      'nav.savedRoutines',
      'nav.saved',
      'nav.guide',
      'nav.settings',
      'nav.account',
      'nav.credits',
      'nav.privacy',
      'auth.logout',
    ].map(t),
  );
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: t('nav.children') })).toBeFocused();
  // axe with the menu open and an entry highlighted.
  await settled(menu);
  await expectNoAxeViolations(page);

  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(menuButton).toBeFocused();

  await menuButton.click();
  await page.getByRole('menuitem', { name: t('nav.children') }).click();
  await expect(page).toHaveURL(/\/children$/);
  await expect(page.getByRole('heading', { level: 1, name: t('nav.children') })).toBeVisible();
});

test('logged out: the menu offers only Inloggen and Bronvermelding', async ({ page }) => {
  await session(page, false);
  const me = page.waitForResponse('**/v1/auth/me');
  await page.goto('/');
  await me;
  await page.getByRole('button', { name: t('topbar.menu') }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText([
    t('nav.login'),
    t('nav.guide'),
    t('nav.credits'),
    t('nav.privacy'),
  ]);
  await expect(menu.getByRole('menuitem', { name: t('auth.logout') })).toHaveCount(0);
  await settled(menu);
  await expectNoAxeViolations(page);
});

test('session unknown (offline): the menu offers the saved PDFs and credits, no logout', async ({
  page,
}) => {
  await fakeApi(page);
  let asked = false;
  await page.route('**/v1/auth/me', (route) => {
    asked = true;
    return route.abort('internetdisconnected');
  });
  await page.goto('/');
  await expect.poll(() => asked).toBe(true);
  await page.getByRole('button', { name: t('topbar.menu') }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem')).toHaveText([
    t('nav.saved'),
    t('nav.guide'),
    t('nav.credits'),
    t('nav.privacy'),
  ]);
  await expect(menu.getByRole('menuitem', { name: t('auth.logout') })).toHaveCount(0);
  await settled(menu);
  await expectNoAxeViolations(page);
  await menu.getByRole('menuitem', { name: t('nav.saved') }).click();
  await expect(page).toHaveURL(/\/saved$/);
});

test('Space on the focused menu button opens the menu', async ({ page }) => {
  await session(page, true);
  await page.goto('/');
  const menuButton = page.getByRole('button', { name: t('topbar.menu') });
  await menuButton.focus();
  await page.keyboard.press('Space');
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
});

test('Nieuwe routine opens the type screen on /', async ({ page }) => {
  await session(page, true);
  await page.goto('/children');
  await page.getByRole('button', { name: t('topbar.menu') }).click();
  await page.getByRole('menuitem', { name: t('nav.newRoutine') }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('textbox', { name: t('routines.editor.text') })).toBeVisible();
});

test('logout from the menu: the login on /, logged-out menu', async ({ page }) => {
  await session(page, true);
  let loggedOut = false;
  await page.route('**/v1/auth/logout', (route) => {
    loggedOut = true;
    return route.fulfill({ json: {} });
  });
  await page.goto('/children');
  const menuButton = page.getByRole('button', { name: t('topbar.menu') });
  await menuButton.click();
  await page.getByRole('menuitem', { name: t('auth.logout') }).click();
  await expect(page).toHaveURL(/\/$/);
  expect(loggedOut).toBe(true);
  await expect(page.getByRole('menu')).toBeHidden();
  await menuButton.click();
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText([
    t('nav.login'),
    t('nav.guide'),
    t('nav.credits'),
    t('nav.privacy'),
  ]);
});

test('logout refused by the API: an error is announced and the parent stays logged in', async ({
  page,
}) => {
  await session(page, true);
  await page.route('**/v1/auth/logout', (route) =>
    route.fulfill({ status: 500, json: { error: 'internal' } }),
  );
  await page.goto('/children');
  const menuButton = page.getByRole('button', { name: t('topbar.menu') });
  await menuButton.click();
  await page.getByRole('menuitem', { name: t('auth.logout') }).click();
  await expect(page.getByRole('alert')).toHaveText(t('auth.logoutFailed'));
  await expect(page).toHaveURL(/\/children$/);
  await expect(page.getByRole('menu')).toBeHidden();
  await expectNoAxeViolations(page);
  await menuButton.click();
  await expect(
    page.getByRole('menu').getByRole('menuitem', { name: t('auth.logout') }),
  ).toBeVisible();
});

// Bugbot on #106: the bar fetched /me once, so it kept the old menu after a login or a
// logout on the login pages until a reload.
test('the menu follows a login with the mailed link and a logout on the login page', async ({
  page,
}) => {
  let loggedIn = false;
  await fakeApi(page);
  await page.route('**/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        user: loggedIn ? { id: 'u1', email: 'ouder@example.org', emailVerified: true } : null,
      },
    }),
  );
  await page.route('**/v1/auth/magic-link/lookup', (route) =>
    route.fulfill({ json: { email: 'ouder@example.org' } }),
  );
  await page.route('**/v1/auth/magic-link/verify', (route) => {
    loggedIn = true;
    return route.fulfill({ json: {} });
  });
  await page.route('**/v1/auth/logout', (route) => {
    loggedIn = false;
    return route.fulfill({ json: {} });
  });
  const menuButton = page.getByRole('button', { name: t('topbar.menu') });
  const menu = page.getByRole('menu');

  await page.goto('/login/finish#token=t');
  await page.getByRole('button', { name: t('auth.finish.submit') }).click();
  await expect(page.getByRole('status')).toHaveText(t('auth.finish.done'));
  await menuButton.click();
  await expect(menu.getByRole('menuitem', { name: t('auth.logout') })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // Client-side to /login, so the bar is not rebuilt by a page load.
  await page.evaluate(() => {
    history.pushState(null, '', '/login');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await page
    .getByRole('main')
    .getByRole('button', { name: t('auth.logout') })
    .click();
  await expect(page.getByLabel(t('auth.login.emailLabel'))).toBeVisible();
  await menuButton.click();
  await expect(menu.getByRole('menuitem', { name: t('nav.login') })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: t('auth.logout') })).toHaveCount(0);
});
