import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  alternatives,
  card,
  cardButton,
  cardLabels,
  cards,
  currentPicto,
  dragHandle,
  openCard,
  openMoreOptions,
  stepField,
  unsureChoices,
  barStatus,
  expectSaved,
  openChangeBySentence,
  routineBar,
} from './cards';
import { CHILD_ID, fakeApi } from './fake-api';

// Web redesign story 3 (design 6.2): closed cards open in place, one at a time. An edit in
// the open card keeps it open and puts focus where the edit leaves it; Escape and "Klaar"
// close it and focus returns to its button. The handle beside each card drags it to another
// place, with a mouse or by touch (Task 4); Up and Down stay the accessible way.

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

const expanded = (page: Page) => page.locator('[aria-expanded="true"][aria-labelledby]');

async function withCards(page: Page, options: Parameters<typeof fakeApi>[1] = {}) {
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

test('a closed card is one button; opening it shows the label field, without focus', async ({
  page,
}) => {
  await withCards(page);
  const button = cardButton(page, 'Tanden poetsen');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(stepField(page, 'labelField')).toHaveCount(0);
  // From the keyboard: WebKit does not focus a button on click (macOS behaviour).
  await button.focus();
  await page.keyboard.press('Enter');
  const open = await openCard(page, 'Tanden poetsen');
  const field = stepField(open, 'labelField');
  await expect(field).toHaveValue('Tanden poetsen');
  await expect(button).toBeFocused();
  // The panel follows its header in the tab order.
  await page.keyboard.press('Tab');
  await expect(button).not.toBeFocused();
  expect(await open.evaluate((li) => li.contains(document.activeElement))).toBe(true);
});

test('rename in the open card: saved, the card stays open, focus on its header', async ({
  page,
}) => {
  const api = await withCards(page);
  const open = await openCard(page, 'Tanden poetsen');
  const field = stepField(open, 'labelField');
  await field.fill('Wakker worden');
  await field.press('Enter');
  await expectSaved(page, api, 2);
  await expect(cardLabels(page)).toHaveText(['Opstaan', 'Wakker worden', 'Piano oefenen']);
  const header = cardButton(page, 'Wakker worden');
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  await expect(header).toBeFocused();
  expect(api.edits[0]?.edit).toEqual({ op: 'rename', stepId: 's2', label: 'Wakker worden' });
});

test('Up in the open card moves it; it stays open with focus on Up', async ({ page }) => {
  const api = await withCards(page);
  const open = await openCard(page, 'Tanden poetsen');
  const up = open.getByRole('button', { name: t('routines.steps.moveUp'), exact: true });
  await up.click();
  await expect(cardLabels(page)).toHaveText(['Tanden poetsen', 'Opstaan', 'Piano oefenen']);
  await expect(cardButton(page, 'Tanden poetsen')).toHaveAttribute('aria-expanded', 'true');
  await expect(up).toBeFocused();
  await expect(up).toHaveAttribute('aria-disabled', 'true');
  expect(api.edits[0]?.edit).toEqual({ op: 'move', stepId: 's2', toIndex: 0 });
});

test('Escape closes the card, drops unsaved text and focus returns to its button', async ({
  page,
}) => {
  const api = await withCards(page);
  const open = await openCard(page, 'Tanden poetsen');
  const field = stepField(open, 'labelField');
  await field.fill('Iets anders');
  await field.press('Escape');
  const button = cardButton(page, 'Tanden poetsen');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(stepField(page, 'labelField')).toHaveCount(0);
  await expect(button).toBeFocused();

  // Again: open, close with "Klaar", open with the keyboard, close by its header.
  await openCard(page, 'Tanden poetsen');
  await expect(stepField(page, 'labelField')).toHaveValue('Tanden poetsen');
  await page.getByRole('button', { name: t('cards.done'), exact: true }).click();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Enter');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();
  expect(api.edits).toEqual([]);
});

test('one card at a time: opening another closes the first', async ({ page }) => {
  await withCards(page);
  await openCard(page, 'Opstaan');
  await openCard(page, 'Tanden poetsen');
  // Opened by click, focus is on the new card's header, never left on the page body.
  await expect(cardButton(page, 'Tanden poetsen')).toBeFocused();
  await expect(cardButton(page, 'Opstaan')).toHaveAttribute('aria-expanded', 'false');
  await expect(expanded(page)).toHaveCount(1);
  await expect(stepField(page, 'labelField')).toHaveCount(1);
});

test('removing the open middle card: focus on the card that took its place', async ({ page }) => {
  const api = await withCards(page);
  const open = await openCard(page, 'Tanden poetsen');
  await open.getByRole('button', { name: t('routines.steps.remove'), exact: true }).click();
  await expect(cardLabels(page)).toHaveText(['Opstaan', 'Piano oefenen']);
  await expect(expanded(page)).toHaveCount(0);
  await expect(cardButton(page, 'Piano oefenen')).toBeFocused();
  expect(api.edits[0]?.edit).toEqual({ op: 'remove', stepId: 's2' });
});

test('a click right after typing a name saves both: first the name, then the click', async ({
  page,
}) => {
  const api = await withCards(page);
  const open = await openCard(page, 'Tanden poetsen');
  await stepField(open, 'labelField').fill('Tanden poetsen en plassen');
  // Leaving the field for the button starts the name save; the click must not be lost.
  await open.getByRole('button', { name: t('routines.steps.remove'), exact: true }).click();
  await expect(cardLabels(page)).toHaveText(['Opstaan', 'Piano oefenen']);
  expect(api.edits.map((e) => e.edit)).toEqual([
    { op: 'rename', stepId: 's2', label: 'Tanden poetsen en plassen' },
    { op: 'remove', stepId: 's2' },
  ]);
});

test('removing the open last card: focus on the card before it', async ({ page }) => {
  await withCards(page);
  const open = await openCard(page, 'Piano oefenen');
  await open.getByRole('button', { name: t('routines.steps.remove'), exact: true }).click();
  await expect(cardLabels(page)).toHaveText(['Opstaan', 'Tanden poetsen']);
  await expect(cardButton(page, 'Tanden poetsen')).toBeFocused();
});

test('axe: no violations with a card open, and with "Meer opties" open', async ({ page }) => {
  await withCards(page);
  await openCard(page, 'Opstaan');
  await expectNoAxeViolations(page);
  const open = await openMoreOptions(page, 'Opstaan');
  await expect(open.getByRole('checkbox', { name: t('routines.steps.doneBox') })).toBeVisible();
  await expectNoAxeViolations(page);
});

test('closing right after an edit still puts focus on the card button', async ({ page }) => {
  await withCards(page);
  const open = await openCard(page, 'Tanden poetsen');
  const field = stepField(open, 'labelField');
  await field.fill('Wakker worden');
  await field.press('Enter');
  const header = cardButton(page, 'Wakker worden');
  await expect(header).toBeFocused();

  // Escape from the label field, the edit's focus target still being the header.
  await stepField(card(page, 'Wakker worden'), 'labelField').focus();
  await page.keyboard.press('Escape');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await expect(header).toBeFocused();

  // "Sluiten" with the keyboard after a time edit. No "Bewaren": Enter or leaving saves.
  const again = await openCard(page, 'Wakker worden');
  const time = stepField(again, 'timeField');
  await time.fill('07:15');
  await expect(
    again.getByRole('button', { name: new RegExp(t('routines.steps.save')) }),
  ).toHaveCount(0);
  await time.press('Enter');
  await expect(again.locator('time')).toHaveAttribute('datetime', '07:15');
  await expect(header).toBeFocused();
  const done = again.getByRole('button', { name: t('cards.done'), exact: true });
  await done.focus();
  await page.keyboard.press('Enter');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await expect(header).toBeFocused();

  // Escape from the time field drops the typed time.
  await openCard(page, 'Wakker worden');
  const field2 = stepField(card(page, 'Wakker worden'), 'timeField');
  await field2.fill('09:30');
  await field2.press('Escape');
  await expect(header).toHaveAttribute('aria-expanded', 'false');
  await expect(stepField(page, 'timeField')).toHaveCount(0);
  await expect(header).toBeFocused();
  await expect(card(page, 'Wakker worden').locator('time')).toHaveAttribute('datetime', '07:15');
});

// Task 3: the other pictos come from a search for the step's label (the picker route).
const BRUSH_SEARCH = ['brush-teeth', 'wash-hands', 'play', 'rest', 'wait', 'get-up', 'wash-hands'];

test('the open card offers up to 5 other pictos for its label; one tap swaps it', async ({
  page,
}) => {
  const api = await withCards(page, { pickerSearch: { 'tanden poetsen': BRUSH_SEARCH } });
  const open = await openCard(page, 'Tanden poetsen');
  const others = alternatives(open, 'Tanden poetsen');
  // Seven results: the current picto and a repeat go, five stay, in the search's order.
  await expect(others.getByRole('button')).toHaveText([
    'Handen wassen',
    'Vrij spelen',
    'Rusten',
    'Wachten',
    'Opstaan',
  ]);
  expect(api.pickerQueries).toContain('?locale=nl-BE&q=Tanden+poetsen');
  await expectNoAxeViolations(page);

  await others.getByRole('button', { name: 'Rusten', exact: true }).click();
  await expectSaved(page, api, 2);
  expect(api.edits.at(-1)?.edit).toEqual({
    op: 'swap',
    stepId: 's2',
    conceptId: 'daily.rest',
    symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
  });
  // The card stays open on the new picto; the old one is now among the others.
  const header = cardButton(page, 'Tanden poetsen');
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  await expect(header).toBeFocused();
  await expect(currentPicto(open)).toContainText('rusten');
  await expect(others.getByRole('button')).toHaveText([
    'Tanden poetsen',
    'Handen wassen',
    'Vrij spelen',
    'Wachten',
    'Opstaan',
  ]);
});

test('a failed search shows no other pictos, and "Meer…" still opens the picker', async ({
  page,
}) => {
  const api = await withCards(page, { pickerSearchFails: true });
  const open = await openCard(page, 'Tanden poetsen');
  await expect.poll(() => api.pickerQueries).toContain('?locale=nl-BE&q=Tanden+poetsen');
  await expect(alternatives(open, 'Tanden poetsen')).toHaveCount(0);
  await open.getByRole('button', { name: t('cards.more'), exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('opening another card during a save: focus stays on that card after the answer', async ({
  page,
}) => {
  let release = () => {};
  const editGate = new Promise<void>((resolve) => (release = resolve));
  try {
    const api = await withCards(page, { editGate });
    const open = await openCard(page, 'Tanden poetsen');
    const field = stepField(open, 'labelField');
    await field.fill('Wakker worden');
    await field.press('Enter');
    await expect(barStatus(page)).toHaveText(t('routines.steps.saving'));
    await cardButton(page, 'Opstaan').click();
    await expect(cardButton(page, 'Opstaan')).toHaveAttribute('aria-expanded', 'true');
    await expect(cardButton(page, 'Opstaan')).toBeFocused();
    release();
    await expectSaved(page, api, 2);
    await expect(barStatus(page)).toHaveText(t('topbar.saved'));
    await expect(cardButton(page, 'Opstaan')).toHaveAttribute('aria-expanded', 'true');
    await expect(cardButton(page, 'Opstaan')).toBeFocused();
  } finally {
    release();
  }
});

test('a late answer for another card never shows in the open one', async ({ page }) => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  // A held request left open at teardown would go on to the network; always answer it.
  try {
    await withCards(page, {
      pickerSearch: { opstaan: ['wash-hands', 'play'], 'tanden poetsen': ['rest', 'wait'] },
      pickerGates: { opstaan: gate },
    });
    await openCard(page, 'Opstaan');
    const open = await openCard(page, 'Tanden poetsen');
    const others = alternatives(open, 'Tanden poetsen');
    await expect(others.getByRole('button')).toHaveText(['Rusten', 'Wachten']);
    const late = page.waitForResponse((r) => r.url().includes('q=Opstaan'));
    release();
    await late;
    // Give React a moment to (not) apply the late answer.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    await expect(others.getByRole('button')).toHaveText(['Rusten', 'Wachten']);
    await expect(page.getByRole('button', { name: 'Handen wassen', exact: true })).toHaveCount(0);
  } finally {
    release();
  }
});

test('an unsure step is an amber card with 3 large pictos; one tap resolves it', async ({
  page,
}) => {
  const api = await withCards(page);
  const unsure = card(page, 'Piano oefenen');
  await expect(unsure).toHaveClass(/bg-unsure-soft/);
  const choices = unsureChoices(page, 'Piano oefenen');
  await expect(choices.getByRole('button')).toHaveText(['wachten', 'rusten', 'vrij spelen']);
  for (const button of await choices.getByRole('button').all()) {
    const box = await button.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(96);
    expect(box?.height).toBeGreaterThanOrEqual(96);
  }
  await expectNoAxeViolations(page);

  // Open, it still asks; its button opens the tools too (rename, move, remove).
  const open = await openCard(page, 'Piano oefenen');
  await expect(unsureChoices(page, 'Piano oefenen').getByRole('button')).toHaveCount(3);
  await expect(stepField(open, 'labelField')).toHaveValue('Piano oefenen');
  await expectNoAxeViolations(page);
  await open.getByRole('button', { name: t('cards.done'), exact: true }).click();
  await expect(cardButton(page, 'Piano oefenen')).toHaveAttribute('aria-expanded', 'false');

  await choices.getByRole('button', { name: 'rusten', exact: true }).click();
  await expectSaved(page, api, 2);
  expect(api.edits.at(-1)?.edit).toEqual({
    op: 'swap',
    stepId: 's3',
    conceptId: 'daily.rest',
    symbol: { setId: 'test-set', setVersion: '1.0.0', symbolId: 'rest' },
  });
  await expect(choices).toHaveCount(0);
  await expect(unsure).not.toHaveClass(/bg-unsure-soft/);
  await expect(cardButton(page, 'Piano oefenen')).toBeFocused();
});

// Task 4: drag by the handle. Pointer events only, so a mouse and a finger work alike.
const ORDER = ['Opstaan', 'Tanden poetsen', 'Piano oefenen'];

/** The centre of a locator's box, in viewport pixels. */
async function centre(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error('no box');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A point just inside the top of the first card: above its midpoint, inside the list. */
async function aboveFirstCard(page: Page) {
  const box = await cards(page).first().boundingBox();
  if (!box) throw new Error('no box');
  expect(box.y).toBeGreaterThan(0);
  return { x: box.x + box.width / 2, y: box.y + 8 };
}

type Point = { x: number; y: number };

/** The box of the step list. */
async function listBox(page: Page) {
  const box = await page.getByRole('list', { name: t('routines.steps.title') }).boundingBox();
  if (!box) throw new Error('no box');
  return box;
}

const noMarks = (page: Page) => cards(page).and(page.locator('[data-drag]'));

/**
 * Presses the mouse on the handle of `label` and moves it in 5 steps to the point `to` gives,
 * read once the handle is scrolled into view.
 */
async function mouseDragStart(page: Page, label: string, to: (from: Point) => Promise<Point>) {
  const from = await centre(dragHandle(page, label));
  const target = await to(from);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 5 });
}

/** Lets the page handle what it was sent, then asserts nothing was saved or moved. */
async function expectNoMove(page: Page, api: { edits: unknown[] }) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
  await expect(cardLabels(page)).toHaveText(ORDER);
  await expect(noMarks(page)).toHaveCount(0);
  expect(api.edits).toEqual([]);
}

test('drag the last card by its handle to the top: one move edit', async ({ page }) => {
  const api = await withCards(page);
  await expect(dragHandle(page, 'Piano oefenen')).toHaveAttribute('aria-hidden', 'true');
  await expect(dragHandle(page, 'Piano oefenen')).toHaveAttribute('tabindex', '-1');
  const handleBox = await dragHandle(page, 'Piano oefenen').boundingBox();
  expect(handleBox?.width).toBeGreaterThanOrEqual(48);
  expect(handleBox?.height).toBeGreaterThanOrEqual(48);

  await mouseDragStart(page, 'Piano oefenen', () => aboveFirstCard(page));
  // While dragging: the card is lifted and a line shows where it will land.
  await expect(card(page, 'Piano oefenen')).toHaveAttribute('data-drag', 'lifted');
  await expect(card(page, 'Opstaan')).toHaveAttribute('data-drag', 'before');
  await expectNoAxeViolations(page);
  await page.mouse.up();

  await expect(cardLabels(page)).toHaveText(['Piano oefenen', 'Opstaan', 'Tanden poetsen']);
  await expectSaved(page, api, 2);
  expect(api.edits.map((e) => e.edit)).toEqual([{ op: 'move', stepId: 's3', toIndex: 0 }]);
  await expect(noMarks(page)).toHaveCount(0);
  // The drag did not open the card.
  await expect(cardButton(page, 'Piano oefenen')).toHaveAttribute('aria-expanded', 'false');
  await expect(expanded(page)).toHaveCount(0);
});

test('a drag dropped back on its own place makes no edit', async ({ page }) => {
  const api = await withCards(page);
  let from: Point = { x: 0, y: 0 };
  await mouseDragStart(page, 'Piano oefenen', async (start) => {
    from = start;
    return { x: start.x, y: start.y - 40 };
  });
  await page.mouse.move(from.x, from.y, { steps: 5 });
  await page.mouse.up();
  await expectNoMove(page, api);
});

test('a drop just above the list lands first', async ({ page }) => {
  const api = await withCards(page);
  await mouseDragStart(page, 'Piano oefenen', async () => {
    const box = await listBox(page);
    expect(box.y).toBeGreaterThan(30);
    return { x: box.x + box.width / 2, y: box.y - 30 };
  });
  await expect(card(page, 'Opstaan')).toHaveAttribute('data-drag', 'before');
  await page.mouse.up();
  await expect(cardLabels(page)).toHaveText(['Piano oefenen', 'Opstaan', 'Tanden poetsen']);
  expect(api.edits.map((e) => e.edit)).toEqual([{ op: 'move', stepId: 's3', toIndex: 0 }]);
  await expect(noMarks(page)).toHaveCount(0);
});

test('a drag that ends far below the list makes no edit', async ({ page }) => {
  const api = await withCards(page);
  await mouseDragStart(page, 'Piano oefenen', () => aboveFirstCard(page));
  const box = await listBox(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height + 300, { steps: 5 });
  // Out of reach: no line, the card stays lifted until the release.
  await expect(
    cards(page).and(page.locator('[data-drag="before"], [data-drag="after"]')),
  ).toHaveCount(0);
  await page.mouse.up();
  await expectNoMove(page, api);
});

test('without pointer capture the drag still works and ends off the handle', async ({ page }) => {
  await page.addInitScript(() => {
    Element.prototype.setPointerCapture = () => {
      throw new Error('no capture');
    };
  });
  const api = await withCards(page);
  await mouseDragStart(page, 'Piano oefenen', () => aboveFirstCard(page));
  await expect(card(page, 'Piano oefenen')).toHaveAttribute('data-drag', 'lifted');
  await expect(card(page, 'Opstaan')).toHaveAttribute('data-drag', 'before');
  // Released over card 1, far from the handle.
  await page.mouse.up();
  await expect(cardLabels(page)).toHaveText(['Piano oefenen', 'Opstaan', 'Tanden poetsen']);
  expect(api.edits.map((e) => e.edit)).toEqual([{ op: 'move', stepId: 's3', toIndex: 0 }]);
  await expect(noMarks(page)).toHaveCount(0);

  // A second drag starts again (nothing stuck), and one released off the handle on its own
  // place ends with no edit.
  await mouseDragStart(page, 'Tanden poetsen', async (start) => ({ x: start.x + 60, y: start.y }));
  await expect(card(page, 'Tanden poetsen')).toHaveAttribute('data-drag', 'lifted');
  await page.mouse.up();
  await expect(noMarks(page)).toHaveCount(0);
  expect(api.edits).toHaveLength(1);
});

test('Escape mid-drag cancels it: no edit', async ({ page }) => {
  const api = await withCards(page);
  await mouseDragStart(page, 'Piano oefenen', () => aboveFirstCard(page));
  await expect(card(page, 'Piano oefenen')).toHaveAttribute('data-drag', 'lifted');
  await page.keyboard.press('Escape');
  await expect(noMarks(page)).toHaveCount(0);
  await page.mouse.up();
  await expectNoMove(page, api);
});

test('drag by touch: the last card to the top', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'webkit-phone', 'no touch driver in WebKit (S23-7)');
  test.skip(!testInfo.project.name.endsWith('-phone'), 'touch is the phone case');
  const api = await withCards(page);
  const from = await centre(dragHandle(page, 'Piano oefenen'));
  const to = await aboveFirstCard(page);
  expect(to.y).toBeGreaterThan(0);
  const cdp = await page.context().newCDPSession(page);
  const touch = (
    type: 'touchStart' | 'touchMove' | 'touchEnd',
    points: { x: number; y: number }[],
  ) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [from]);
  for (let step = 1; step <= 5; step++) {
    const f = step / 5;
    await touch('touchMove', [
      { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f },
    ]);
  }
  await touch('touchEnd', []);
  await expect(cardLabels(page)).toHaveText(['Piano oefenen', 'Opstaan', 'Tanden poetsen']);
  expect(api.edits.map((e) => e.edit)).toEqual([{ op: 'move', stepId: 's3', toIndex: 0 }]);
  await expect(noMarks(page)).toHaveCount(0);
  await expect(cardButton(page, 'Piano oefenen')).toHaveAttribute('aria-expanded', 'false');
});

// Task 5: under the cards, the dialogs, and the routine in the top bar (design 6.1, 6.2).
test.describe('the routine in the top bar', () => {
  test('names the child and the routine once the cards exist', async ({ page }) => {
    await withCards(page);
    await expect(routineBar(page).locator('bdi')).toHaveText(['Lukas', 'Ochtend']);
    await expect(routineBar(page)).toContainText('Lukas · Ochtend');
    // Idle: the status line is there (so a change is announced) but says nothing.
    await expect(barStatus(page)).toHaveText('');
    // The save status lives in the bar: no status element inside the steps region.
    await expect(
      page.getByRole('region', { name: t('routines.steps.title') }).getByRole('status'),
    ).toHaveCount(0);
  });

  test('an edit shows "Bezig met bewaren..." and then "Bewaard" in the bar', async ({ page }) => {
    let release = () => {};
    const editGate = new Promise<void>((resolve) => (release = resolve));
    const api = await withCards(page, { editGate });
    try {
      const open = await openCard(page, 'Opstaan');
      await open.getByRole('button', { name: t('routines.steps.moveDown'), exact: true }).click();
      await expect(barStatus(page)).toHaveText(t('routines.steps.saving'));
      release();
      await expectSaved(page, api, 2);
      await expect(barStatus(page)).toHaveText(t('topbar.saved'));
    } finally {
      release();
    }
  });

  test('leaving the editor (☰ → Kinderen) clears the routine from the bar', async ({ page }) => {
    // The menu is built from the session answer; open it only once /me has answered.
    const me = page.waitForResponse('**/v1/auth/me');
    await withCards(page);
    await me;
    await expect(routineBar(page).locator('bdi')).toHaveCount(2);
    await page.getByRole('button', { name: t('topbar.menu') }).click();
    await page.getByRole('menuitem', { name: t('nav.children') }).click();
    await expect(page.getByRole('heading', { level: 1, name: t('nav.children') })).toBeVisible();
    await expect(routineBar(page).locator('bdi')).toHaveCount(0);
    await expect(barStatus(page)).toHaveCount(0);
  });
});

test.describe('under the cards', () => {
  test('"Stap toevoegen", then "Aanpassen met een zin", closed by default', async ({ page }) => {
    await withCards(page);
    const add = page.getByRole('button', { name: t('routines.steps.add'), exact: true });
    const change = page.getByRole('button', {
      name: t('routines.instruction.title'),
      exact: true,
    });
    await expect(add).toBeVisible();
    await expect(change).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByLabel(t('routines.instruction.label'))).toBeHidden();
    await openChangeBySentence(page);
    await expectNoAxeViolations(page);
    // It closes again while nothing is proposed.
    await change.click();
    await expect(change).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByLabel(t('routines.instruction.label'))).toBeHidden();
  });

  test('axe: the symbol picker dialog opened from "Meer…"', async ({ page }) => {
    await withCards(page);
    const open = await openCard(page, 'Tanden poetsen');
    await open.getByRole('button', { name: t('cards.more'), exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // With a category chosen, so the results and a pressed category are checked too.
    const hygiene = dialog.getByRole('button', { name: /^Verzorging/ });
    await hygiene.click();
    await expect(hygiene).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByRole('button', { name: 'Handen wassen' })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });
});

// Task 6: the whole flow at both sizes, a quiet open card, and the bar with a flagged title.
test('core flow: type, make cards, fix an unsure step, rename, reorder, add', async ({ page }) => {
  const api = await fakeApi(page);
  await page.goto(`/routines/new?child=${CHILD_ID}`);
  await page.getByLabel(t('routines.editor.text')).fill('opstaan, tanden poetsen, piano');
  await page.getByRole('button', { name: t('routines.editor.submit') }).click();
  await expect(cardLabels(page)).toHaveText(['Opstaan', 'Tanden poetsen', 'Piano oefenen']);
  await expectNoAxeViolations(page);

  // The unsure step: one tap on one of its 3 pictos.
  await unsureChoices(page, 'Piano oefenen').getByRole('button', { name: 'rusten' }).click();
  await expectSaved(page, api, 2);
  await expect(unsureChoices(page, 'Piano oefenen')).toHaveCount(0);
  await expectNoAxeViolations(page);

  // Rename in the open card.
  const open = await openCard(page, 'Tanden poetsen');
  // Leaving the field saves it, and focus stays where the parent went.
  await stepField(open, 'labelField').fill('Tanden poetsen en spoelen');
  await page.keyboard.press('Tab');
  await expectSaved(page, api, 3);
  await expect(page.getByRole('button', { name: t('routines.steps.moveUp') })).toBeFocused();
  await expect(cardLabels(page)).toHaveText([
    'Opstaan',
    'Tanden poetsen en spoelen',
    'Piano oefenen',
  ]);
  await expectNoAxeViolations(page);

  // Reorder with Down; the card stays open (found again by its new name).
  await card(page, 'Tanden poetsen en spoelen')
    .getByRole('button', { name: t('routines.steps.moveDown'), exact: true })
    .click();
  await expectSaved(page, api, 4);
  await expect(cardLabels(page)).toHaveText([
    'Opstaan',
    'Piano oefenen',
    'Tanden poetsen en spoelen',
  ]);
  await card(page, 'Tanden poetsen en spoelen')
    .getByRole('button', { name: t('cards.done'), exact: true })
    .click();
  await expect(expanded(page)).toHaveCount(0);
  await expectNoAxeViolations(page);

  // Add a step through the picker.
  await page.getByRole('button', { name: t('routines.steps.add'), exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /^Spelen/ }).click();
  await dialog.getByRole('button', { name: 'Vrij spelen' }).click();
  await expectSaved(page, api, 5);
  await expect(cardLabels(page)).toHaveText([
    'Opstaan',
    'Piano oefenen',
    'Tanden poetsen en spoelen',
    'Vrij spelen',
  ]);
  await expectNoAxeViolations(page);
  expect(api.edits.map((e) => e.edit['op'])).toEqual(['swap', 'rename', 'move', 'add']);
});

test('reduced motion: opening a card runs no animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await withCards(page);
  const button = cardButton(page, 'Opstaan');
  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const open = card(page, 'Opstaan');
  await expect(stepField(open, 'labelField')).toBeVisible();
  expect(await open.evaluate((li) => li.getAnimations({ subtree: true }).length)).toBe(0);
  // No element of the card has a transition left (motion-reduce sets the property to none).
  expect(
    await open.evaluate((li) =>
      [li, ...li.querySelectorAll('*')]
        .filter((el) => {
          const style = getComputedStyle(el);
          return parseFloat(style.transitionDuration) > 0 && style.transitionProperty !== 'none';
        })
        .map((el) => el.outerHTML.slice(0, 80)),
    ),
  ).toEqual([]);
});

test('the top bar with a flagged title has no axe violations', async ({ page }) => {
  await withCards(page, { titleFlagged: true });
  await expect(routineBar(page)).toContainText(t('routines.steps.titleFlagged'));
  await expectNoAxeViolations(page);
});

test('a typed but unsent sentence survives closing and reopening the panel', async ({ page }) => {
  await withCards(page);
  await openChangeBySentence(page);
  const field = page.getByLabel(t('routines.instruction.label'));
  await field.fill('zwemmen na school');
  const trigger = page.getByRole('button', { name: t('routines.instruction.title'), exact: true });
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(field).toBeHidden();
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(field).toHaveValue('zwemmen na school');
});

test('a name with an emoji shows a hint and is not saved', async ({ page }) => {
  const api = await withCards(page);
  const open = await openCard(page, 'Opstaan');
  const field = stepField(open, 'labelField');
  await field.fill('Opstaan ☀️');
  const hint = open.getByText(t('routines.steps.noEmoji'));
  await expect(hint).toBeVisible();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await page.keyboard.press('Tab');
  await field.focus();
  await field.press('Enter');
  // Enter keeps focus in the field next to its hint, so a second Enter does not close the card.
  await expect(field).toBeFocused();
  await field.press('Enter');
  await expect(field).toBeVisible();
  expect(api.edits).toHaveLength(0);
  await field.fill('Opstaan');
  await expect(hint).toBeHidden();
  await expectNoAxeViolations(page);
});

test('right after a new name, "Meer…" opens the picker searching for that new name', async ({
  page,
}) => {
  const api = await withCards(page);
  const open = await openCard(page, 'Tanden poetsen');
  await stepField(open, 'labelField').fill('Douchen');
  await open.getByRole('button', { name: t('cards.more'), exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('searchbox')).toHaveValue('Douchen');
  await expectSaved(page, api, 2);
  await expect(dialog).toBeVisible();
  expect(api.edits[0]?.edit).toEqual({ op: 'rename', stepId: 's2', label: 'Douchen' });
});

test('the picture picker opens already searching for the step name', async ({ page }) => {
  const api = await withCards(page);
  const open = await openCard(page, 'Tanden poetsen');
  await open.getByRole('button', { name: t('cards.more'), exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('searchbox')).toHaveValue('Tanden poetsen');
  expect(api.pickerQueries.at(-1)).toContain('q=Tanden+poetsen');
});
