import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { cards } from './cards';
import { CHILD_ID, LUKAS, ROUTINE_ID, fakeApi, type Child } from './fake-api';

// Web redesign story 2 (design 6.4): `/` is the type screen when logged in, the login when
// logged out. Once the cards exist the address names the routine (history replace), without
// a new editor; "New routine" in the menu opens an empty type screen without a page load.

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

const textBox = (page: Page) => page.getByRole('textbox', { name: t('routines.editor.text') });
const submit = (page: Page) => page.getByRole('button', { name: t('routines.editor.submit') });
const steps = cards;
const menuButton = (page: Page) => page.getByRole('button', { name: t('topbar.menu') });
const forChild = (nickname: string) => t('type.forChild').replace('{nickname}', nickname);
const picker = (page: Page) => page.getByRole('button', { name: /^Voor: / });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const headingFor = (nickname: string) => t('type.heading').replace('{nickname}', nickname);
const lastChild = (page: Page) => page.evaluate(() => localStorage.getItem('picto.lastChild'));

const MILA: Child = {
  id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
  nickname: 'Mila',
  ageBand: null,
  consent: { given: true, wordingVersion: '1' },
};

async function newRoutineFromMenu(page: Page) {
  // A menu closed just before is still mounted during its exit animation, and its stale
  // outside-click listener would dismiss the one opened now.
  await expect(page.getByRole('menu')).toHaveCount(0);
  await menuButton(page).click();
  await page.getByRole('menuitem', { name: t('nav.newRoutine') }).click();
}

/** Opens `/` from the login page through the menu (a client-side push), and makes cards. */
async function makeCards(page: Page) {
  await page.goto('/login');
  await newRoutineFromMenu(page);
  await expect(page).toHaveURL('/');
  await textBox(page).fill('opstaan, tanden poetsen');
  await submit(page).click();
  await expect(page).toHaveURL(new RegExp(`/routines/${ROUTINE_ID}\\?child=${CHILD_ID}$`));
  await expect(steps(page)).toHaveCount(3);
}

test('logged out, / shows the login', async ({ page }) => {
  await fakeApi(page, { session: 'out' });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: t('auth.login.title') })).toBeVisible();
  await expect(textBox(page)).toHaveCount(0);
});

test('offline on /: the saved PDFs are one tap away', async ({ page }) => {
  await fakeApi(page);
  await page.route('**/v1/**', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveText(t('routines.editor.loadError'));
  await expect(page.getByRole('main').getByRole('link', { name: t('nav.saved') })).toHaveAttribute(
    'href',
    '/saved',
  );
});

test('logged in, / shows the text box for the first child', async ({ page }) => {
  await fakeApi(page);
  await page.goto('/');
  await expect(textBox(page)).toBeVisible();
  await expect(page).toHaveURL('/');
});

test('/routines/new?child=<id> lands on /?child=<id>', async ({ page }) => {
  await fakeApi(page);
  await page.goto(`/routines/new?child=${CHILD_ID}`);
  await expect(textBox(page)).toBeVisible();
  await expect(page).toHaveURL(`/?child=${CHILD_ID}`);
});

test('making cards names the routine; reload reopens it; Back leaves', async ({ page }) => {
  const api = await fakeApi(page);
  await makeCards(page);
  // A new editor would open the routine from the API; the same editor already has it.
  expect(api.routineReads).toBe(0);

  await page.reload();
  await expect(steps(page)).toHaveCount(3);
  expect(api.routineReads).toBeGreaterThanOrEqual(1);

  await page.goBack();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/login');
});

test('New routine from a routine: empty text box, no reload', async ({ page }) => {
  await fakeApi(page);
  await makeCards(page);
  await page.evaluate(() => {
    (window as unknown as { __marker?: number }).__marker = 1;
  });
  await newRoutineFromMenu(page);
  await expect(page).toHaveURL('/');
  await expect(textBox(page)).toHaveValue('');
  await expect(steps(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(1);
});

test('axe: / logged in', async ({ page }) => {
  await fakeApi(page);
  await page.goto('/');
  await expect(textBox(page)).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
});

test('keyboard: Enter opens the picker, arrows reach Mila, Enter picks her; she is kept', async ({
  page,
}) => {
  await fakeApi(page, { children: [LUKAS, MILA] });
  await page.goto('/');
  await expect(heading(page)).toHaveText(headingFor('Lukas'));
  await expect(picker(page)).toHaveText(forChild('Lukas'));

  await picker(page).focus();
  await page.keyboard.press('Enter');
  const mila = page.getByRole('menuitemradio', { name: 'Mila' });
  await expect(page.getByRole('menuitemradio', { name: 'Lukas' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(mila).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(picker(page)).toBeFocused();
  await expect(heading(page)).toHaveText(headingFor('Mila'));
  await expect(picker(page)).toHaveText(forChild('Mila'));
  await expect(page).toHaveURL(`/?child=${MILA.id}`);
  expect(await lastChild(page)).toBe(MILA.id);

  // A fresh `/` without `?child=`: the child stored on this device is selected.
  await page.goto('/');
  await expect(heading(page)).toHaveText(headingFor('Mila'));
  await page.reload();
  await expect(heading(page)).toHaveText(headingFor('Mila'));
});

test('another child after the cards: the cards go, the address is a new routine', async ({
  page,
}) => {
  const api = await fakeApi(page, { children: [LUKAS, MILA] });
  await makeCards(page);
  const reads = api.routineReads;

  // Picking the child already selected changes nothing.
  await picker(page).click();
  await page.getByRole('menuitemradio', { name: 'Lukas' }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(steps(page)).toHaveCount(3);
  await expect(page).toHaveURL(new RegExp(`/routines/${ROUTINE_ID}\\?child=${CHILD_ID}$`));

  await picker(page).click();
  await page.getByRole('menuitemradio', { name: 'Mila' }).click();
  await expect(page).toHaveURL(`/?child=${MILA.id}`);
  await expect(steps(page)).toHaveCount(0);
  await expect(heading(page)).toHaveText(headingFor('Mila'));
  expect(api.routineReads).toBe(reads);
  expect(await lastChild(page)).toBe(MILA.id);
});

test('making cards: the text stays, one calm status, a second submit sends nothing', async ({
  page,
}) => {
  let release = () => {};
  const draftGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const api = await fakeApi(page, { draftGate });
  await page.goto('/');
  await textBox(page).fill('opstaan, tanden poetsen');
  await submit(page).focus();
  await page.keyboard.press('Enter');

  await expect(page.getByRole('status').filter({ hasText: t('routines.editor.busy') })).toHaveCount(
    1,
  );
  await expect(page.locator('form[aria-busy="true"]')).toHaveCount(1);
  await expect(textBox(page)).toHaveValue('opstaan, tanden poetsen');
  await expect(textBox(page)).toHaveAttribute('readonly', '');
  await expect(submit(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(picker(page)).toBeDisabled();
  await expect(page.getByRole('progressbar')).toHaveCount(0);

  // A second press while the draft is held: the button keeps focus and nothing is sent.
  await page.keyboard.press('Enter');
  await expect(submit(page)).toBeFocused();
  release();
  await expect(steps(page)).toHaveCount(3);
  expect(api.drafts).toBe(1);
});

test('axe: / with the child picker open', async ({ page }) => {
  await fakeApi(page, { children: [LUKAS, MILA] });
  await page.goto('/');
  await picker(page).click();
  await expect(page.getByRole('menu')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
});

const nicknameField = (page: Page) =>
  page.getByRole('textbox', { name: t('children.add.nicknameLabel') });
const consentBox = (page: Page) =>
  page.getByRole('checkbox', {
    name: t('children.consent.checkbox').replace('{nickname}', 'Lukas'),
  });
const consentSubmit = (page: Page) =>
  page.getByRole('button', { name: t('children.consent.submit') });
const consentText = t('children.consent.body').replaceAll('{nickname}', 'Lukas');

test('first time: add Lukas, consent, make cards', async ({ page }) => {
  const api = await fakeApi(page, { children: [] });
  const paths: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) paths.push(new URL(frame.url()).pathname);
  });
  await page.goto('/');
  await page.evaluate(() => {
    (window as unknown as { __marker?: number }).__marker = 1;
  });
  await expect(heading(page)).toHaveText(t('type.headingNoChild'));
  await expect(textBox(page)).toHaveCount(0);

  await nicknameField(page).fill('Lukas');
  await page.getByRole('combobox', { name: t('children.add.ageBandLabel') }).selectOption('3-5');
  await page.getByRole('button', { name: t('type.addChild.save') }).click();

  await expect(heading(page)).toHaveText(headingFor('Lukas'));
  await expect(picker(page)).toHaveText(forChild('Lukas'));
  await expect(page.getByText(consentText)).toBeVisible();
  // Focus is on the consent block, so a screen reader reads the wording next.
  await expect(page.locator(':focus')).toContainText(consentText);
  await expect(submit(page)).toHaveAttribute('aria-disabled', 'true');
  expect(await lastChild(page)).toBe(CHILD_ID);
  // The checkbox label is a tap target of at least 48 px (A11Y-01).
  const label = page.locator('label[for="child-consent"]');
  expect((await label.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(48);
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);

  // "Make cards" does nothing while the consent is missing (it keeps focus: aria-disabled).
  await textBox(page).fill('opstaan, tanden poetsen');
  await submit(page).focus();
  await page.keyboard.press('Enter');
  await expect(submit(page)).toBeFocused();
  expect(api.drafts).toBe(0);

  await consentBox(page).check();
  await consentSubmit(page).click();
  await expect(page.getByText(consentText)).toHaveCount(0);
  await expect(submit(page)).toHaveAttribute('aria-disabled', 'false');
  await expect(textBox(page)).toHaveValue('opstaan, tanden poetsen');
  expect(new URL(page.url()).pathname).toBe('/');

  await submit(page).click();
  await expect(steps(page)).toHaveCount(3);
  await expect(page).toHaveURL(new RegExp(`/routines/${ROUTINE_ID}\\?child=${CHILD_ID}$`));
  // No page load and no other screen on the way: only `/` until the routine was stored.
  expect(paths.at(-1)).toBe(`/routines/${ROUTINE_ID}`);
  expect(paths.slice(0, -1).every((path) => path === '/')).toBe(true);
  expect(await page.evaluate(() => (window as unknown as { __marker?: number }).__marker)).toBe(1);
  expect(api.drafts).toBe(1);
});

test('add child errors stay inline', async ({ page }) => {
  await fakeApi(page, { children: [], addChild: 'fail-once', consent: 'outdated' });
  await page.goto('/');
  const save = page.getByRole('button', { name: t('type.addChild.save') });

  const long = 'L'.repeat(41);
  await nicknameField(page).fill(long);
  await save.click();
  await expect(page.getByRole('alert')).toHaveText(
    t('type.addChild.tooLong').replace('{max}', '40'),
  );
  await expect(nicknameField(page)).toHaveValue(long);

  // The API answers 500 once.
  await nicknameField(page).fill('Lukas');
  await save.click();
  await expect(page.getByRole('alert')).toHaveText(t('type.addChild.error'));
  await expect(nicknameField(page)).toHaveValue('Lukas');

  // The consent route answers 409: the wording changed.
  await save.click();
  await expect(page.getByText(consentText)).toBeVisible();
  await textBox(page).fill('opstaan');
  await consentBox(page).check();
  await consentSubmit(page).click();
  await expect(page.getByRole('alert')).toHaveText(t('children.consent.outdated'));
  await expect(textBox(page)).toHaveValue('opstaan');
  await expect(submit(page)).toHaveAttribute('aria-disabled', 'true');
});

test('"Kind toevoegen" swaps the picker for the form; cancel brings it back, text kept', async ({
  page,
}) => {
  await fakeApi(page, { children: [LUKAS] });
  await page.goto('/');
  await textBox(page).fill('opstaan');
  await picker(page).click();
  await page.getByRole('menuitem', { name: t('type.addChild') }).click();
  await expect(nicknameField(page)).toBeFocused();
  await expect(picker(page)).toHaveCount(0);
  await expect(textBox(page)).toHaveValue('opstaan');

  await page.getByRole('button', { name: t('type.addChild.cancel') }).click();
  await expect(picker(page)).toBeFocused();
  await expect(textBox(page)).toHaveValue('opstaan');

  await picker(page).click();
  await page.getByRole('menuitem', { name: t('type.addChild') }).click();
  await nicknameField(page).fill('Mila');
  await page.getByRole('button', { name: t('type.addChild.save') }).click();
  await expect(picker(page)).toHaveText(forChild('Mila'));
  await expect(textBox(page)).toHaveValue('opstaan');
  await expect(
    page.getByText(t('children.consent.body').replaceAll('{nickname}', 'Mila')),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/\?child=/);
});

test('consent withdrawn elsewhere: the draft error shows the consent block', async ({ page }) => {
  const api = await fakeApi(page, { children: [LUKAS], consentWithdrawn: true });
  await page.goto('/');
  await textBox(page).fill('opstaan, tanden poetsen');
  await submit(page).click();
  await expect(page.getByText(consentText)).toBeVisible();
  await expect(submit(page)).toHaveAttribute('aria-disabled', 'true');
  await consentBox(page).check();
  await consentSubmit(page).click();
  await expect(page.getByText(consentText)).toHaveCount(0);
  // No automatic resubmit: the parent presses "Make cards" again.
  expect(api.drafts).toBe(1);
  await submit(page).click();
  await expect(steps(page)).toHaveCount(3);
  expect(api.drafts).toBe(2);
});

test('reduced motion: menus open without animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeApi(page, { children: [LUKAS, MILA] });
  await page.goto('/');
  await expect(heading(page)).toHaveText(headingFor('Lukas'));

  for (const opener of [menuButton(page), picker(page)]) {
    await opener.click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    expect(await menu.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  }
});

test('a child from the address is remembered by the next visit', async ({ page }) => {
  await fakeApi(page, { children: [LUKAS, MILA], saved: true });
  // Only on the first load: the init script runs again on every navigation.
  await page.addInitScript((id) => {
    if (localStorage.getItem('picto.lastChild') === null)
      localStorage.setItem('picto.lastChild', id);
  }, MILA.id);
  await page.goto(`/routines/${ROUTINE_ID}?child=${CHILD_ID}`);
  await expect(steps(page)).not.toHaveCount(0);
  await newRoutineFromMenu(page);
  await expect(heading(page)).toHaveText(headingFor('Lukas'));
  // A later visit to `/` (a fresh editor) starts with the child last used.
  await page.goto('/');
  await expect(heading(page)).toHaveText(headingFor('Lukas'));
});

test('/?child=<id> is remembered too', async ({ page }) => {
  await fakeApi(page, { children: [LUKAS, MILA] });
  await page.goto(`/?child=${MILA.id}`);
  await expect(heading(page)).toHaveText(headingFor('Mila'));
  expect(await lastChild(page)).toBe(MILA.id);
  await page.goto('/login');
  await newRoutineFromMenu(page);
  await expect(heading(page)).toHaveText(headingFor('Mila'));
});

test('add child answered 401: the editor asks to log in', async ({ page }) => {
  await fakeApi(page, { children: [], addChild: 'unauthorized' });
  await page.goto('/');
  await nicknameField(page).fill('Lukas');
  await page.getByRole('button', { name: t('type.addChild.save') }).click();
  await expect(page.getByRole('main')).toContainText(t('routines.editor.loginRequired'));
  await expect(page.getByRole('link', { name: t('routines.editor.login') })).toBeVisible();
  await expect(nicknameField(page)).toHaveCount(0);
});

test('the consent block is a group named by its text', async ({ page }) => {
  await fakeApi(page, { children: [{ ...LUKAS, consent: { given: false, wordingVersion: '1' } }] });
  await page.goto('/');
  const group = page.getByRole('group', {
    name: t('children.consent.body').replaceAll('{nickname}', 'Lukas'),
  });
  await expect(group).toBeVisible();
  await expect(group.locator('[id="child-consent"]')).toHaveCount(1);
});

// Bugbot on #108: Cancel while the new child is being saved let the late answer select the
// child and drop the cards on screen. Cancel waits now, like the save button.
test('cancel does nothing while a new child is being saved', async ({ page }) => {
  await fakeApi(page, { children: [LUKAS] });
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/v1/children', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await held;
    return route.fallback();
  });
  await makeCards(page);
  await picker(page).click();
  await page.getByRole('menuitem', { name: t('type.addChild') }).click();
  await nicknameField(page).fill('Mila');
  await page.getByRole('button', { name: t('type.addChild.save'), exact: true }).click();
  const cancel = page.getByRole('button', { name: t('type.addChild.cancel') });
  await expect(cancel).toHaveAttribute('aria-disabled', 'true');
  // Playwright waits for an aria-disabled button to enable; a tap still reaches it.
  await cancel.dispatchEvent('click');
  await expect(nicknameField(page)).toBeVisible();
  await expect(steps(page)).toHaveCount(3);
  release();
  await expect(picker(page)).toHaveText(forChild('Mila'));
});

test('on a phone the cards come into view after "Kaartjes maken"', async ({ page }, info) => {
  await fakeApi(page);
  await page.goto('/');
  await textBox(page).fill('opstaan, tanden poetsen');
  await submit(page).click();
  await expect(steps(page)).toHaveCount(3);
  const title = page.getByRole('heading', { level: 2, name: t('routines.steps.title') });
  await expect(title).toBeFocused();
  // The steps title is near the top of the screen, so the first card shows under it.
  await expect
    .poll(async () => (await title.boundingBox())?.y ?? Infinity)
    .toBeLessThan(info.project.name.endsWith('phone') ? 200 : 400);
  await expect(steps(page).first()).toBeInViewport();
});

test('links and buttons keep the space before the child name', async ({ page }) => {
  await fakeApi(page);
  await page.goto('/children');
  const start = t('children.start').replace('{nickname}', 'Lukas');
  // innerText follows the layout: an inline-flex link would drop the space ("voorLukas").
  await expect
    .poll(() =>
      page.getByRole('link', { name: start }).evaluate((a) => (a as HTMLElement).innerText),
    )
    .toBe(start);
  const remove = t('children.delete').replace('{nickname}', 'Lukas');
  await expect
    .poll(() =>
      page.getByRole('button', { name: remove }).evaluate((b) => (b as HTMLElement).innerText),
    )
    .toBe(remove);
});
