import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { cardLabels } from './cards';
import { CHILD_ID, ROUTINE_ID, fakeApi } from './fake-api';

// S-29 acceptance criteria on phone and desktop:
// 1. List routines per child; open, duplicate, delete.
// 2. Version history with restore; named snapshots such as "schooldagen" and "vakantie".
// Every API call is answered by the fakes (e2e/fake-api.ts), which start with a saved routine
// of two versions: version 1 the draft, version 2 with step 1 renamed to "Wakker worden".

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

const listUrl = `/children/${CHILD_ID}/routines`;
const labels = cardLabels;

test.describe('criterion 1: list, open, duplicate, delete', () => {
  test('lists the routine and opens its latest version in the editor', async ({ page }) => {
    await fakeApi(page, { saved: true });
    await page.goto(listUrl);
    await expect(page.getByRole('heading', { level: 1, name: t('library.title') })).toBeVisible();
    await expect(page.getByText(/Ochtend, versie 2, 3 stappen/)).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole('link', { name: t('library.open') }).click();
    await expect(page).toHaveURL(new RegExp(`/routines/${ROUTINE_ID}\\?child=${CHILD_ID}$`));
    await expect(labels(page).first()).toHaveText('Wakker worden');
  });

  test('duplicates the routine', async ({ page }) => {
    const api = await fakeApi(page, { saved: true });
    await page.goto(listUrl);
    await page.getByRole('button', { name: t('library.duplicate') }).click();
    await expect(page.getByRole('status')).toHaveText(t('library.duplicated'));
    expect(api.duplicates).toBe(1);
  });

  test('deletes the routine after a confirm step, keyboard only', async ({ page }) => {
    const api = await fakeApi(page, { saved: true });
    await page.goto(listUrl);
    const del = page.getByRole('button', { name: t('library.delete') });
    await del.focus();
    await del.press('Enter');
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('alle versies, namen en bewaarde PDF');
    await expectNoAxeViolations(page);
    // Cancel keeps it.
    await confirm.getByRole('button', { name: t('library.deleteCancel') }).press('Enter');
    expect(api.deleted).toBe(false);
    await del.press('Enter');
    await page.getByRole('button', { name: t('library.deleteYes') }).press('Enter');
    await expect(page.getByRole('status')).toHaveText(t('library.deleted'));
    await expect(page.getByText(t('library.empty'))).toBeVisible();
    expect(api.deleted).toBe(true);
  });
});

test.describe('criterion 2: history, restore, named snapshots', () => {
  test('restores version 1 as a new version 3', async ({ page }) => {
    const api = await fakeApi(page, { saved: true });
    await page.goto(listUrl);
    await page.getByRole('link', { name: t('library.history') }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Geschiedenis van Ochtend');
    await expectNoAxeViolations(page);
    await page.getByRole('button', { name: t('history.restore') }).click();
    await expect(page.getByRole('status')).toHaveText('Versie 1 staat terug, als versie 3.');
    expect(api.versions).toHaveLength(3);
    await expect(page.locator('ol.routine-history > li')).toHaveCount(3);
    await page.getByRole('link', { name: t('history.open') }).click();
    await expect(labels(page).first()).toHaveText('Opstaan');
  });

  test('names versions "schooldagen" and "vakantie" and removes a name', async ({ page }) => {
    const api = await fakeApi(page, { saved: true });
    await page.goto(`${listUrl}/${ROUTINE_ID}/history`);
    await page.getByLabel('Naam voor versie 2').fill('schooldagen');
    await page.getByLabel('Naam voor versie 2').press('Enter');
    await expect(page.getByRole('status')).toHaveText(t('history.nameSaved'));
    await page.getByLabel('Naam voor versie 1').fill('vakantie');
    await page
      .locator('li', { has: page.getByLabel('Naam voor versie 1') })
      .getByRole('button', { name: t('history.saveName') })
      .click();
    await expect(page.getByText('Naam: vakantie')).toBeVisible();
    expect(api.names).toEqual({ 1: 'vakantie', 2: 'schooldagen' });

    // Removing a typed and saved name empties the field, without a reload (review finding).
    await page
      .locator('li', { has: page.getByLabel('Naam voor versie 2') })
      .getByRole('button', { name: t('history.clearName') })
      .click();
    await expect(page.getByRole('status')).toHaveText(t('history.nameCleared'));
    await expect(page.getByLabel('Naam voor versie 2')).toHaveValue('');
    await page.getByLabel('Naam voor versie 2').fill('schooldagen');
    await page.getByLabel('Naam voor versie 2').press('Enter');
    await expect(page.getByRole('status')).toHaveText(t('history.nameSaved'));
    await expectNoAxeViolations(page);

    await page.goto(listUrl);
    await expect(page.getByText(/vakantie/)).toBeVisible();
    await expect(page.getByText(/schooldagen/)).toBeVisible();

    await page.goto(`${listUrl}/${ROUTINE_ID}/history`);
    await page
      .locator('li', { has: page.getByLabel('Naam voor versie 1') })
      .getByRole('button', { name: t('history.clearName') })
      .click();
    await expect(page.getByRole('status')).toHaveText(t('history.nameCleared'));
    expect(api.names).toEqual({ 2: 'schooldagen' });
  });
});
