import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { barStatus, card, cardButton, cards, currentPicto, expectSaved, openCard } from './cards';
import { CHILD_ID, ROUTINE_ID, fakeApi } from './fake-api';

// S-22 criterion 4: the core flow on phone and desktop, axe, and a keyboard-only pass.
// The app shows the default locale (nl-BE) until account locale selection lands. The Dutch
// texts are read from the message file: @picto/i18n imports CLDR JSON the way Vite does,
// which plain Node (the Playwright runner) refuses.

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
const EDITOR = `/routines/new?child=${CHILD_ID}`;
const ROUTINE = 'opstaan om 7 uur, tanden poetsen, piano oefenen';

/** WCAG 2.2 AA and everything below it (A11Y-01). */
const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

const textBox = (page: Page) => page.getByLabel(t('routines.editor.text'));
const submit = (page: Page) => page.getByRole('button', { name: t('routines.editor.submit') });
const stepsHeading = (page: Page) =>
  page.getByRole('heading', { level: 2, name: t('routines.steps.title') });

async function openEditor(page: Page) {
  await page.goto(EDITOR);
  await expect(textBox(page)).toBeVisible();
}

test('core flow: type a routine, see label, symbol name and time, pick a candidate', async ({
  page,
}) => {
  const api = await fakeApi(page);
  await openEditor(page);
  await textBox(page).fill(ROUTINE);
  await submit(page).click();

  await expect(stepsHeading(page)).toBeFocused();
  await expect(cards(page)).toHaveCount(3);
  const first = cards(page).nth(0);
  await expect(first).toContainText('Opstaan');
  await expect(first.locator('time')).toHaveAttribute('datetime', '07:00');
  await expect(first.locator('time')).toHaveText('07:00');

  const open = card(page, 'Piano oefenen');
  const group = open.getByRole('group', { name: 'Welke is ‘Piano oefenen’?' });
  await expect(group.getByRole('button')).toHaveCount(3);
  await group.getByRole('button', { name: 'rusten' }).click();

  await expect(cardButton(page, 'Piano oefenen')).toBeFocused();
  // S-23: a pick is an edit, stored as the next version.
  await expectSaved(page, api, 2);
  await expect(open.getByRole('group', { name: /Welke is/ })).toHaveCount(0);
  // The open card names each picture: the first step's, and the one just picked.
  await expect(currentPicto(await openCard(page, 'Opstaan'))).toContainText('opstaan');
  await expect(currentPicto(await openCard(page, 'Piano oefenen'))).toContainText('rusten');
  expect(api.edits).toEqual([
    {
      baseVersion: 1,
      edit: {
        op: 'swap',
        stepId: 's3',
        conceptId: 'daily.rest',
        symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
      },
    },
  ]);
  expect(api.drafts).toBe(1);
});

test('reload keeps the stored routine at its latest version, Back adds no entry (D-2)', async ({
  page,
}) => {
  const api = await fakeApi(page);
  // Where the parent came from, so Back has somewhere to go.
  await page.goto('/children');
  await openEditor(page);
  await textBox(page).fill(ROUTINE);
  await submit(page).click();
  await expect(cards(page)).toHaveCount(3);
  await expect(stepsHeading(page)).toBeFocused();
  const saved = new RegExp(`/routines/${ROUTINE_ID}\\?child=${CHILD_ID}$`);
  await expect(page).toHaveURL(saved);

  await card(page, 'Piano oefenen').getByRole('button', { name: 'rusten' }).click();
  await expectSaved(page, api, 2);

  await page.reload();
  await expect(page).toHaveURL(saved);
  await expect(cards(page)).toHaveCount(3);
  await expect(currentPicto(await openCard(page, 'Piano oefenen'))).toContainText('rusten');
  expect(api.drafts).toBe(1);

  await page.goBack();
  await expect(page).toHaveURL(/\/children$/);
});

test('focus stays put while a pick is saved and is not pulled back when it settles', async ({
  page,
}) => {
  let release = () => {};
  const editGate = new Promise<void>((resolve) => (release = resolve));
  const api = await fakeApi(page, { editGate });
  // A held request left open at teardown would go on to the network; always answer it.
  try {
    await openEditor(page);
    await textBox(page).fill(ROUTINE);
    await submit(page).click();
    const open = card(page, 'Piano oefenen');
    const rest = open.getByRole('button', { name: 'rusten' });
    await rest.focus();
    await page.keyboard.press('Space');

    // Saving: the candidates do nothing (aria-disabled) and focus stays on the pressed one,
    // not on the page body.
    await expect.poll(() => api.edits.length).toBe(1);
    for (const button of await open.getByRole('group').getByRole('button').all()) {
      await expect(button).toHaveAttribute('aria-disabled', 'true');
    }
    await expect(rest).toBeFocused();
    await expect(barStatus(page)).toHaveText(t('routines.steps.saving'));
    // A second press while saving sends nothing.
    await page.keyboard.press('Space');
    expect(api.edits).toHaveLength(1);

    // The parent moves on before the answer; the answer must not take focus back.
    await textBox(page).focus();
    release();
    await expectSaved(page, api, 2);
    await expect(textBox(page)).toBeFocused();
  } finally {
    release();
    await page.waitForLoadState('domcontentloaded');
  }
});

test('layout: one column on a phone, two columns from 60rem', async ({ page }, testInfo) => {
  await fakeApi(page);
  await openEditor(page);
  await textBox(page).fill(ROUTINE);
  await submit(page).click();
  await expect(cards(page)).toHaveCount(3);

  const form = page.locator('.routine-editor-columns > :first-child');
  const list = page.locator('.routine-editor-columns > section.routine-steps');
  const boxes = async () => {
    const f = await form.boundingBox();
    const s = await list.boundingBox();
    if (!f || !s) throw new Error('layout boxes missing');
    return { f, s };
  };
  const expectOneColumn = async () => {
    const { f, s } = await boxes();
    expect(s.y).toBeGreaterThanOrEqual(f.y + f.height);
    // The type screen is a centred column (design 6.1), the steps take the full width.
    expect(Math.abs(s.x + s.width / 2 - (f.x + f.width / 2))).toBeLessThan(1);
  };
  const expectTwoColumns = async () => {
    const { f, s } = await boxes();
    expect(s.x).toBeGreaterThanOrEqual(f.x + f.width);
    expect(Math.abs(s.y - f.y)).toBeLessThan(1);
  };

  if (testInfo.project.name.endsWith('-phone')) await expectOneColumn();
  else await expectTwoColumns();

  // 60rem is 960 CSS pixels at the default font size.
  await page.setViewportSize({ width: 959, height: 800 });
  await expectOneColumn();
  await page.setViewportSize({ width: 960, height: 800 });
  await expectTwoColumns();
});

test.describe('axe (WCAG 2.2 AA tags): no violations', () => {
  test('idle editor', async ({ page }) => {
    await fakeApi(page);
    await openEditor(page);
    await expectNoAxeViolations(page);
  });

  test('editor with steps and candidates', async ({ page }) => {
    await fakeApi(page);
    await openEditor(page);
    await textBox(page).fill(ROUTINE);
    await submit(page).click();
    await expect(cards(page)).toHaveCount(3);
    await expectNoAxeViolations(page);
  });

  test('editor with an error', async ({ page }) => {
    await fakeApi(page, { draft: 'unavailable' });
    await openEditor(page);
    await textBox(page).fill(ROUTINE);
    await submit(page).click();
    await expect(page.getByRole('alert')).toHaveText(t('routines.error.unavailable'));
    await expectNoAxeViolations(page);
  });
});

/** What has focus, as a short name the assertions can read. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return 'body';
    return el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}:${el.textContent?.trim() ?? ''}`;
  });

/** Presses `key` until `target` has focus; fails after 60 presses (a trap or a missing stop). */
async function tabUntil(page: Page, key: string, target: string) {
  for (let i = 0; i < 60; i += 1) {
    if ((await focused(page)) === target) return;
    await page.keyboard.press(key);
  }
  expect(await focused(page)).toBe(target);
}

/** The focus ring of the focused control; a card's button draws it on its ::after layer. */
const outline = (page: Page, pseudo: '::after' | null = null) =>
  page.evaluate((pseudo) => {
    const el = document.activeElement;
    if (!el) return '';
    const style = getComputedStyle(el, pseudo);
    return `${style.outlineStyle} ${style.outlineWidth}`;
  }, pseudo);

test('keyboard only: order, Enter and Space, focus after parse and pick, focus ring, no trap', async ({
  page,
  browserName,
}) => {
  const api = await fakeApi(page);
  await openEditor(page);
  // WebKit on macOS moves to buttons and links with Option+Tab only (Safari default).
  const tab = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  const back = `${tab === 'Tab' ? '' : 'Alt+'}Shift+Tab`;
  const press = (key: string) => page.keyboard.press(key);

  // Forward order: the top bar's menu button, then the child picker ("Voor: Lukas"), text
  // box, submit, back link.
  await press(tab);
  expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(
    t('topbar.menu'),
  );
  await press(tab);
  // The picker's trigger has an ID from the menu library; it is known by its text.
  expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-haspopup'))).toBe(
    'menu',
  );
  expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe(
    'Voor: Lukas',
  );
  expect(await outline(page)).toBe('solid 3px');
  await press(tab);
  expect(await focused(page)).toBe('#routine-text');
  // The short tips sit between the text box and the button; closed, they are one stop.
  await press(tab);
  expect(await focused(page)).toBe(`summary:${t('type.tips.summary')}`);
  expect(await outline(page)).toBe('solid 3px');
  await press(tab);
  expect(await focused(page)).toBe(`button:${t('routines.editor.submit')}`);
  expect(await outline(page)).toBe('solid 3px');
  await press(tab);
  expect(await focused(page)).toBe(`a:${t('routines.editor.back')}`);
  // Backwards again to the text box.
  await press(back);
  await press(back);
  await press(back);
  expect(await focused(page)).toBe('#routine-text');

  // Type and submit with Enter on the button.
  await page.keyboard.type(ROUTINE);
  await press(tab);
  await press(tab);
  await press('Enter');
  await expect(stepsHeading(page)).toBeFocused();
  expect(api.drafts).toBe(1);

  // From the heading the next stop is the first card's button (story 3), with a ring.
  await press(tab);
  expect(await focused(page)).toBe('button:Opstaan');
  expect(await outline(page, '::after')).toBe('solid 3px');
  // On to the third step's candidates; Space picks the second one.
  await tabUntil(page, tab, 'button:wachten');
  expect(await outline(page)).toBe('solid 3px');
  await press(tab);
  expect(await focused(page)).toBe('button:rusten');
  await press('Space');
  await expect(cardButton(page, 'Piano oefenen')).toBeFocused();
  expect(api.edits).toHaveLength(1);

  // No trap: Tab walks on to the back link and then out of the page's controls.
  await tabUntil(page, tab, `a:${t('routines.editor.back')}`);
  await press(tab);
  expect(await focused(page)).not.toBe(`a:${t('routines.editor.back')}`);
  await press(back);
  expect(await focused(page)).toBe(`a:${t('routines.editor.back')}`);
});
