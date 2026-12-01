import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  card,
  cardButton,
  cardLabels,
  cards,
  currentPicto,
  openCard,
  openMoreOptions,
  stepField,
  expectSaved,
} from './cards';
import { CHILD_ID, fakeApi } from './fake-api';

// S-23 acceptance criteria on phone and desktop (Chromium and WebKit):
// 1. Swap opens a visual symbol picker with search and category browse (works without typing).
// 2. Rename, reorder (keyboard; the handle drag is in cards.spec.ts), add or remove a step, set
//    time, toggle done box and location copy.
// Since story 3 every tool sits in the step's open card (e2e/cards.ts opens it).
// 3. Every edit saves a new routine version.
// Every API call is answered by the fakes (e2e/fake-api.ts); the Dutch texts are read from the
// message file, as in routine-editor.spec.ts.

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

/** A control in the open card of the step with this label, by its message. */
async function control(page: Page, id: string, label: string) {
  const open = await openCard(page, label);
  return open.getByRole('button', { name: t(id), exact: true });
}
/** "Meer…" in the open card of the step: it opens the symbol picker. */
const more = (page: Page, label: string) => control(page, 'cards.more', label);
const dialog = (page: Page) => page.getByRole('dialog');

async function withSteps(page: Page, options: Parameters<typeof fakeApi>[1] = {}) {
  const api = await fakeApi(page, options);
  await page.goto(`/routines/new?child=${CHILD_ID}`);
  await page.getByLabel(t('routines.editor.text')).fill('opstaan, tanden poetsen, piano');
  await page.getByRole('button', { name: t('routines.editor.submit') }).click();
  await expect(cards(page)).toHaveCount(3);
  return api;
}

async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

/** Activates a focused control with the keyboard only. */
const enter = (target: Locator) => target.press('Enter');

test.describe('criterion 1: swap through the visual picker', () => {
  test('browse a category and choose a picture, keyboard only and without typing', async ({
    page,
  }) => {
    const api = await withSteps(page);
    const open = await more(page, 'Tanden poetsen');
    await open.focus();
    await enter(open);

    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toHaveAccessibleName('Kies een prent voor Tanden poetsen');
    const hygiene = dialog(page).getByRole('button', { name: /^Verzorging/ });
    await hygiene.focus();
    await enter(hygiene);
    await expect(hygiene).toHaveAttribute('aria-pressed', 'true');
    const choice = dialog(page).getByRole('button', { name: 'Handen wassen' });
    // The picker is visual: every result shows its picture.
    await expect(choice.locator('img')).toHaveAttribute('src', /\/test-symbols\/wash-hands\.svg$/);
    await expect(choice.locator('img')).toHaveAttribute('alt', '');
    await choice.focus();
    await enter(choice);

    await expect(dialog(page)).toBeHidden();
    // The card stays open on the new picture; focus is on its header.
    await expect(currentPicto(card(page, 'Tanden poetsen'))).toContainText('handen wassen');
    await expect(cardButton(page, 'Tanden poetsen')).toBeFocused();
    await expectSaved(page, api, 2);
    expect(api.edits).toEqual([
      {
        baseVersion: 1,
        edit: {
          op: 'swap',
          stepId: 's2',
          conceptId: 'hygiene.wash-hands',
          symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'wash-hands' },
        },
      },
    ]);
    // Browsing typed nothing: the open card and the picker both searched for the step's name
    // (the picker opens on that search), then only the category went to the picker route.
    // (Distinct queries: React StrictMode runs the first load twice in development.)
    expect([...new Set(api.pickerQueries)]).toEqual([
      '?locale=nl-BE&q=Tanden+poetsen',
      '?locale=nl-BE&category=hygiene',
    ]);
  });

  test('Tab walks the picker in reading order and never reaches the page behind it', async ({
    page,
    browserName,
  }) => {
    await withSteps(page);
    const open = await more(page, 'Tanden poetsen');
    await open.focus();
    await enter(open);
    await expect(dialog(page).getByRole('button', { name: /^Spelen/ })).toBeVisible();

    // WebKit on macOS moves Tab between text fields only; Option+Tab reaches every control,
    // as a Safari keyboard user would press it.
    const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    /**
     * What has focus: a picker control (its ID, else its text), "browser" when focus is in the
     * browser's own interface (no element, or the dialog box itself on the way back in), and
     * "page" for anything behind the dialog. The modal dialog makes the page inert, so focus
     * may go to the browser after the last control (native dialog behaviour), never to the page.
     */
    const focused = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el === document.documentElement) return 'browser';
        if (el.matches('dialog.symbol-picker')) return 'browser';
        if (!el.closest('dialog.symbol-picker')) return 'page';
        return el.id || (el.textContent ?? '').trim();
      });
    /** Presses the key `count` times; the picker controls that had focus, in that order. */
    const walk = async (count: number, key = tab) => {
      const seen: string[] = [];
      for (let i = 0; i < count; i += 1) {
        await page.keyboard.press(key);
        seen.push(await focused());
      }
      expect(seen).not.toContain('page');
      return seen.filter((s) => s !== 'browser');
    };
    const close = t('routines.picker.close');
    const searchButton = t('routines.picker.searchButton');
    const isCategory = (seen: string | undefined, name: string) =>
      seen?.startsWith(`${name} `) ?? false;

    // The modal dialog takes focus on its first control.
    expect(await focused()).toBe(close);
    // More presses than the dialog has controls: one round in reading order, then back to the
    // first control, and focus never reaches the page.
    const round = await walk(9);
    expect(isCategory(round[0], 'Dagelijks')).toBe(true);
    expect(isCategory(round[1], 'Verzorging')).toBe(true);
    expect(isCategory(round[2], 'Spelen')).toBe(true);
    // The picker opens on a search for the step's name, so its results come next.
    const found = (await dialog(page).locator('.picker-results button').allTextContents()).map(
      (s) => s.trim(),
    );
    expect(found.length).toBeGreaterThan(0);
    expect(round.slice(3, 6 + found.length)).toEqual([
      'symbol-picker-search',
      searchButton,
      ...found,
      close,
    ]);

    // Choose a category with the keyboard: its results come after the search button.
    while (!isCategory(await focused(), 'Verzorging')) await page.keyboard.press(tab);
    await page.keyboard.press('Enter');
    const results = dialog(page).locator('.picker-results button');
    await expect(results).toHaveCount(2);
    // In the order they are shown.
    const shown = (await results.allTextContents()).map((s) => s.trim());
    expect([...shown].sort()).toEqual(['Handen wassen', 'Tanden poetsen']);
    const rest = await walk(10);
    expect(rest.slice(0, 6)).toEqual([
      expect.stringMatching(/^Spelen /),
      'symbol-picker-search',
      searchButton,
      ...shown,
      close,
    ]);
  });

  test('search by word', async ({ page }) => {
    await withSteps(page);
    await (await more(page, 'Opstaan')).click();
    await dialog(page).getByLabel(t('routines.picker.search')).fill('rust');
    await dialog(page)
      .getByRole('button', { name: t('routines.picker.searchButton') })
      .click();
    await expect(dialog(page).locator('.picker-results button')).toHaveCount(1);
    await dialog(page).getByRole('button', { name: 'Rusten' }).click();
    await expect(currentPicto(card(page, 'Opstaan'))).toContainText('rusten');
  });

  test('a search after browsing looks in every category, and a category clears the search', async ({
    page,
  }) => {
    await withSteps(page);
    await (await more(page, 'Opstaan')).click();
    const hygiene = dialog(page).getByRole('button', { name: /^Verzorging/ });
    await hygiene.click();
    await expect(hygiene).toHaveAttribute('aria-pressed', 'true');

    // "Rusten" is in Dagelijks, not in the pressed Verzorging: the search still finds it.
    const box = dialog(page).getByLabel(t('routines.picker.search'));
    await box.fill('rust');
    await box.press('Enter');
    await expect(dialog(page).locator('.picker-results button')).toHaveCount(1);
    await expect(dialog(page).getByRole('button', { name: 'Rusten' })).toBeVisible();
    await expect(hygiene).toHaveAttribute('aria-pressed', 'false');

    // Browsing again empties the search box, and a second press turns the category off.
    await hygiene.click();
    await expect(hygiene).toHaveAttribute('aria-pressed', 'true');
    await expect(box).toHaveValue('');
    await expect(dialog(page).locator('.picker-results button')).toHaveCount(2);
    await hygiene.click();
    await expect(hygiene).toHaveAttribute('aria-pressed', 'false');
    await expect(dialog(page).locator('.picker-results button')).toHaveCount(0);
  });

  test('Escape closes the picker without a change and focus returns to "Meer…"', async ({
    page,
  }) => {
    const api = await withSteps(page);
    const open = await more(page, 'Opstaan');
    await open.click();
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(open).toBeFocused();
    // The Escape closed only the picker, not the card behind it.
    await expect(cardButton(page, 'Opstaan')).toHaveAttribute('aria-expanded', 'true');
    expect(api.edits).toEqual([]);
  });

  test('axe: no violations with the picker open on a category', async ({ page }) => {
    await withSteps(page);
    await (await more(page, 'Opstaan')).click();
    await dialog(page)
      .getByRole('button', { name: /^Dagelijks/ })
      .click();
    await expect(dialog(page).locator('.picker-results button')).toHaveCount(3);
    await expectNoAxeViolations(page);
  });
});

test.describe('criterion 2: hand edits', () => {
  test('rename a step', async ({ page }) => {
    const api = await withSteps(page);
    const open = await openCard(page, 'Opstaan');
    const field = stepField(open, 'labelField');
    await field.fill('Uit bed');
    await field.press('Enter');
    await expect(cardLabels(page).nth(0)).toHaveText('Uit bed');
    await expect(cardButton(page, 'Uit bed')).toBeFocused();
    expect(api.edits[0]?.edit).toEqual({ op: 'rename', stepId: 's1', label: 'Uit bed' });
  });

  test('rename the routine title in the top bar (issue #70)', async ({ page }) => {
    const api = await withSteps(page);
    const pencil = page
      .getByRole('banner')
      .getByRole('button', { name: t('routines.steps.renameTitle'), exact: true });
    await pencil.click();
    const field = page.getByLabel(t('routines.steps.titleField'));
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Ochtend');
    await field.fill('Ochtend (vakantie)');
    await field.press('Enter');
    await expect(pencil).toBeFocused();
    await expect(page.getByRole('banner')).toContainText('Ochtend (vakantie)');
    expect(api.edits[0]?.edit).toEqual({ op: 'set-title', title: 'Ochtend (vakantie)' });

    // Escape closes without a change; focus goes back to the pencil.
    await pencil.click();
    await expectNoAxeViolations(page);
    await page.getByLabel(t('routines.steps.titleField')).press('Escape');
    await expect(page.getByLabel(t('routines.steps.titleField'))).toHaveCount(0);
    await expect(pencil).toBeFocused();
    expect(api.edits).toHaveLength(1);
  });

  test('reorder with the keyboard: focus stays on the moved step', async ({ page }) => {
    const api = await withSteps(page);
    const down = await control(page, 'routines.steps.moveDown', 'Opstaan');
    await down.focus();
    await enter(down);
    await expect(cardLabels(page)).toHaveText(['Tanden poetsen', 'Opstaan', 'Piano oefenen']);
    await expect(down).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cardLabels(page)).toHaveText(['Tanden poetsen', 'Piano oefenen', 'Opstaan']);
    // The last step cannot move further down.
    await expect(down).toHaveAttribute('aria-disabled', 'true');
    expect(api.edits.map((e) => [e.baseVersion, e.edit])).toEqual([
      [1, { op: 'move', stepId: 's1', toIndex: 1 }],
      [2, { op: 'move', stepId: 's1', toIndex: 2 }],
    ]);
  });

  test('add a step through the picker; its name is the picture name', async ({ page }) => {
    const api = await withSteps(page);
    await page.getByRole('button', { name: t('routines.steps.add') }).click();
    await expect(dialog(page)).toHaveAccessibleName(t('routines.picker.titleAdd'));
    await dialog(page)
      .getByRole('button', { name: /^Spelen/ })
      .click();
    await dialog(page).getByRole('button', { name: 'Vrij spelen' }).click();
    await expect(cards(page)).toHaveCount(4);
    await expect(cardLabels(page).nth(3)).toHaveText('Vrij spelen');
    await expect(cardButton(page, 'Vrij spelen')).toBeFocused();
    expect(api.edits[0]?.edit).toMatchObject({ op: 'add', index: 3, label: 'Vrij spelen' });
  });

  test('remove a step; focus goes to the step that took its place', async ({ page }) => {
    const api = await withSteps(page);
    await (await control(page, 'routines.steps.remove', 'Tanden poetsen')).click();
    await expect(cardLabels(page)).toHaveText(['Opstaan', 'Piano oefenen']);
    await expect(cardButton(page, 'Piano oefenen')).toBeFocused();
    expect(api.edits[0]?.edit).toEqual({ op: 'remove', stepId: 's2' });
  });

  test('the last step cannot be removed', async ({ page }) => {
    const api = await withSteps(page);
    await (await control(page, 'routines.steps.remove', 'Opstaan')).click();
    await expect(cards(page)).toHaveCount(2);
    await (await control(page, 'routines.steps.remove', 'Tanden poetsen')).click();
    await expect(cards(page)).toHaveCount(1);
    const last = await control(page, 'routines.steps.remove', 'Piano oefenen');
    await expect(last).toHaveAttribute('aria-disabled', 'true');
    // Still focusable, so a keyboard user hears it is unavailable; pressing it does nothing.
    await last.focus();
    await page.keyboard.press('Enter');
    await expect(cards(page)).toHaveCount(1);
    expect(api.edits).toHaveLength(2);
  });

  test('set and clear a time', async ({ page }) => {
    const api = await withSteps(page);
    const open = await openCard(page, 'Tanden poetsen');
    const field = stepField(open, 'timeField');
    await field.fill('07:15');
    await field.press('Enter');
    await expect(open.locator('time')).toHaveAttribute('datetime', '07:15');
    await expect(field).toHaveValue('07:15');
    // After each save the card stays open and focus is on its header.
    const header = cardButton(page, 'Tanden poetsen');
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await expect(header).toBeFocused();
    await open.getByRole('button', { name: t('routines.steps.clearTime') }).click();
    await expect(open.locator('time')).toHaveCount(0);
    await expect(field).toHaveValue('');
    await expect(header).toHaveAttribute('aria-expanded', 'true');
    await expect(header).toBeFocused();
    expect(api.edits.map((e) => e.edit)).toEqual([
      { op: 'set-time', stepId: 's2', time: '07:15' },
      { op: 'set-time', stepId: 's2', time: null },
    ]);
  });

  test('leaving a new time for "Geen tijd" saves it and keeps focus on that button', async ({
    page,
  }) => {
    const api = await withSteps(page);
    const open = await openCard(page, 'Tanden poetsen');
    await stepField(open, 'timeField').fill('07:15');
    const clear = open.getByRole('button', { name: t('routines.steps.clearTime') });
    await clear.focus();
    await expect(open.locator('time')).toHaveAttribute('datetime', '07:15');
    await expect(clear).toBeFocused();
    expect(api.edits.map((e) => e.edit)).toEqual([{ op: 'set-time', stepId: 's2', time: '07:15' }]);
  });

  test('toggle the done box and the location copy', async ({ page }) => {
    const api = await withSteps(page);
    const open = await openMoreOptions(page, 'Opstaan');
    const doneBox = open.getByRole('checkbox', { name: t('routines.steps.doneBox') });
    const copy = open.getByRole('checkbox', { name: t('routines.steps.locationCopy') });
    await expect(doneBox).not.toBeChecked();
    await doneBox.focus();
    await page.keyboard.press('Space');
    // The box shows what the server stored, so it changes once the save answered.
    await expect(doneBox).toBeChecked();
    await expect(doneBox).toBeFocused();
    // A toggle while that save runs would do nothing: wait for it to be stored.
    await expectSaved(page, api, 2);
    await copy.click();
    await expect(copy).toBeChecked();
    await expectSaved(page, api, 3);
    expect(api.edits.map((e) => e.edit)).toEqual([
      { op: 'set-done-box', stepId: 's1', value: true },
      { op: 'set-location-copy', stepId: 's1', value: true },
    ]);
  });

  test('axe: no violations with the steps and a card open', async ({ page }) => {
    await withSteps(page);
    await openCard(page, 'Opstaan');
    await expectNoAxeViolations(page);
  });
});

test.describe('criterion 3: every edit saves a new version', () => {
  test('each edit is made on the version on screen and answers the next one', async ({ page }) => {
    const api = await withSteps(page);
    await (await control(page, 'routines.steps.moveDown', 'Opstaan')).click();
    await expectSaved(page, api, 2);
    const open = await openMoreOptions(page, 'Opstaan');
    await open.getByRole('checkbox', { name: t('routines.steps.doneBox') }).click();
    await expectSaved(page, api, 3);
    await (await control(page, 'routines.steps.remove', 'Piano oefenen')).click();
    await expectSaved(page, api, 4);
    expect(api.edits.map((e) => e.baseVersion)).toEqual([1, 2, 3]);
    expect(api.versions).toHaveLength(4);
  });

  test('an edit made on an old version shows the latest one and asks to redo the change', async ({
    page,
  }) => {
    const api = await withSteps(page, { conflictOnce: true });
    await (await control(page, 'routines.steps.remove', 'Opstaan')).click();
    await expect(page.getByRole('alert')).toHaveText(t('routines.edit.error.conflict'));
    await expect(cards(page)).toHaveCount(3);
    // The next edit is made on the latest version and is stored.
    await (await control(page, 'routines.steps.remove', 'Opstaan')).click();
    await expect(cards(page)).toHaveCount(2);
    await expectSaved(page, api, 3);
    expect(api.edits.map((e) => e.baseVersion)).toEqual([1, 2]);
  });
});
