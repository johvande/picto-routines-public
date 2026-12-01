import { expect, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Shared helpers for the step cards (web redesign story 3): the list, one card, its header
// button and opening a card. Role-based, so the specs do not depend on class names.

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

/** The step cards, in order. */
export const cards = (page: Page) =>
  page.getByRole('list', { name: t('routines.steps.title') }).locator(':scope > li');

/** The label of every card, in order. */
export const cardLabels = (page: Page) => cards(page).locator('[data-slot="step-label"]');

/** The card of the step with this label. */
export const card = (page: Page, label: string) =>
  cards(page).filter({ has: cardButton(page, label) });

/** The button that opens and closes the card of the step with this label. */
export const cardButton = (page: Page, label: string) =>
  page.getByRole('button', { name: t('cards.open').replace('{label}', label), exact: true });

/** Opens the card of the step with this label and waits until it is open. */
export async function openCard(page: Page, label: string) {
  const button = cardButton(page, label);
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  const open = card(page, label);
  await settled(open);
  return open;
}

/** Waits until the card's opening transition is over (axe reads colours mid-fade otherwise). */
const settled = (open: Locator) =>
  expect.poll(() => open.evaluate((li) => li.getAnimations({ subtree: true }).length)).toBe(0);

/** Opens "Meer opties" in the open card of the step with this label. */
export async function openMoreOptions(page: Page, label: string) {
  const open = await openCard(page, label);
  const trigger = open.getByRole('button', { name: t('cards.moreOptions') });
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await settled(open);
  return open;
}

/** The current picto of an open card (its name shows as text next to it). */
export const currentPicto = (open: Locator) =>
  open.getByRole('figure', { name: t('cards.current') });

/** The label or time field of a card (the input only, not other controls it names). */
export const stepField = (scope: Page | Locator, field: 'labelField' | 'timeField') =>
  scope.getByLabel(t(`routines.steps.${field}`)).locator('xpath=self::input');

/** The other pictos of an open card (story 3, Task 3). */
export const alternatives = (open: Locator, label: string) =>
  open.getByRole('group', { name: t('cards.alternatives').replace('{label}', label) });

/** The question of an unsure card with its 3 candidates. */
export const unsureChoices = (page: Page, label: string) =>
  card(page, label).getByRole('group', { name: t('cards.unsure').replace('{label}', label) });

/**
 * The drag handle beside a card's button (story 3, Task 4). It is hidden from screen readers
 * (they use Up and Down), so it is found by its slot, not by role.
 */
export const dragHandle = (page: Page, label: string) =>
  card(page, label).locator('[data-slot="drag-handle"]');

/** The routine and its save status in the top bar (story 3, Task 5). */
export const routineBar = (page: Page) => page.getByRole('banner');

/** The save status line in the top bar. */
export const barStatus = (page: Page) => routineBar(page).getByRole('status');

/**
 * Waits until the fake API stored this version and the bar says it is saved. The bar says only
 * "Bewaard", the same after every save, so the version count tells this save from the last.
 */
export async function expectSaved(page: Page, api: { versions: unknown[] }, version: number) {
  await expect.poll(() => api.versions.length).toBe(version);
  await expect(barStatus(page)).toHaveText(t('topbar.saved'));
}

/** Opens "Aanpassen met een zin" under the cards and waits until its panel shows. */
export async function openChangeBySentence(page: Page) {
  const trigger = page.getByRole('button', { name: t('routines.instruction.title'), exact: true });
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel(t('routines.instruction.label'))).toBeVisible();
  return trigger;
}
