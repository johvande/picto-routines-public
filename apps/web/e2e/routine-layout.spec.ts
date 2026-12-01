import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { expectSaved } from './cards';
import { CHILD_ID, fakeApi } from './fake-api';

// S-24 acceptance criteria on phone and desktop (Chromium and WebKit):
// 1. Pick template, paper size, orientation, colour mode and options.
// 2. Preview shows rasterised pages of the real PDF, debounced on edit.
// 3. Default paper from locale.
// Every API call is answered by the fakes (e2e/fake-api.ts): the preview route gives two PNG
// pages, as the API does with the real renderer (packages/renderer preview integration test).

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

const previewPages = (page: Page) => page.locator('.preview-pages img');
const layoutRegion = (page: Page) => page.getByRole('region', { name: t('routines.layout.title') });

async function withPreview(page: Page, options: Parameters<typeof fakeApi>[1] = {}) {
  const api = await fakeApi(page, options);
  await page.goto(`/routines/new?child=${CHILD_ID}`);
  await page.getByLabel(t('routines.editor.text')).fill('opstaan, tanden poetsen, piano');
  await page.getByRole('button', { name: t('routines.editor.submit') }).click();
  await expect(layoutRegion(page)).toBeVisible();
  return api;
}

const lastEdit = (api: Awaited<ReturnType<typeof fakeApi>>) => api.edits.at(-1);
const lastLayout = (api: Awaited<ReturnType<typeof fakeApi>>) => lastEdit(api)?.edit['layout'];

/**
 * Clicks a radio or checkbox. The controls show what the server stored, so the state changes
 * when the save answers, not on the click (Playwright's check() expects it at once).
 */
async function choose(
  page: Page,
  api: Awaited<ReturnType<typeof fakeApi>>,
  label: string,
  version: number,
) {
  await layoutRegion(page).getByLabel(label).click();
  await expectSaved(page, api, version);
}

test.describe('criterion 2: preview of the real PDF pages', () => {
  test('shows the pages of the stored version, named by page number', async ({ page }) => {
    const api = await withPreview(page);
    await expect(previewPages(page)).toHaveCount(2);
    await expect(previewPages(page).first()).toHaveAttribute('alt', 'Pagina 1 van 2');
    await expect(previewPages(page).first()).toHaveAttribute('src', /^data:image\/png;base64,/);
    expect(api.previews).toEqual([1]);
  });

  test('asks once for the last of two quick edits (debounced)', async ({ page }) => {
    const api = await withPreview(page);
    await expect(previewPages(page)).toHaveCount(2);
    const region = layoutRegion(page);
    await region.getByLabel(t('routines.layout.showTimes')).click();
    await expectSaved(page, api, 2);
    await region.getByLabel(t('routines.layout.showLabels')).click();
    await expectSaved(page, api, 3);
    await expect(page.locator('.preview-pages')).not.toHaveAttribute('aria-busy', 'true');
    await expect(previewPages(page)).toHaveCount(2);
    expect(api.previews).toEqual([1, 3]);
  });

  test('saves the last choice made while a save runs, on the new version, then previews once', async ({
    page,
  }) => {
    const api = await withPreview(page);
    await expect(previewPages(page)).toHaveCount(2);
    // The first save answers only when released, so the next choices are made while it runs.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    await page.route('**/versions', async (route) => {
      if (route.request().method() === 'POST' && first) {
        first = false;
        await held;
      }
      await route.fallback();
    });
    const region = layoutRegion(page);
    await region.getByLabel(t('routines.layout.template.horizontalRow')).click();
    await region.getByLabel(t('routines.layout.template.cutOutCards')).click();
    await region.getByLabel(t('routines.layout.template.nowNext')).click();
    // The picker shows the last choice at once; the preview asks nothing while the save runs,
    // not even after the debounce time.
    await expect(region.getByLabel(t('routines.layout.template.nowNext'))).toBeChecked();
    await page.waitForTimeout(700);
    expect(api.previews).toEqual([1]);
    release();
    await expectSaved(page, api, 3);
    expect(api.edits.map((e) => [e.baseVersion, e.edit['layout']])).toEqual([
      [1, expect.objectContaining({ template: 'horizontal-row' })],
      [2, expect.objectContaining({ template: 'now-next' })],
    ]);
    await expect.poll(() => api.previews).toEqual([1, 3]);
  });

  test('names the fix when the routine cannot print', async ({ page }) => {
    await withPreview(page, { previewRefusal: 'unresolved-steps' });
    const panel = page.getByRole('region', { name: t('routines.preview.title') });
    await expect(panel.getByRole('alert')).toHaveText(t('routines.preview.error.unresolvedSteps'));
    await expect(previewPages(page)).toHaveCount(0);
  });
});

test.describe('criterion 1: pick template, paper, orientation, colour mode and options', () => {
  test('choose a template with the arrow keys; focus stays on it', async ({ page }) => {
    const api = await withPreview(page);
    // Version 1's preview first; an edit within the debounce time would skip it.
    await expect(previewPages(page)).toHaveCount(2);
    const strip = page.getByLabel(t('routines.layout.template.verticalStrip'));
    await expect(strip).toBeChecked();
    await strip.focus();
    await strip.press('ArrowDown');
    const row = page.getByLabel(t('routines.layout.template.horizontalRow'));
    await expectSaved(page, api, 2);
    await expect(row).toBeChecked();
    await expect(row).toBeFocused();
    expect(lastEdit(api)).toEqual({
      baseVersion: 1,
      edit: {
        op: 'set-layout',
        layout: {
          template: 'horizontal-row',
          paper: { size: 'A4', orientation: 'portrait' },
          options: {},
        },
      },
    });
    await expect.poll(() => api.previews).toEqual([1, 2]);
  });

  test('paper size, orientation and a custom size in mm', async ({ page }) => {
    const api = await withPreview(page);
    const region = layoutRegion(page);
    await region.getByLabel(t('routines.layout.paper'), { exact: true }).selectOption('Letter');
    await expectSaved(page, api, 2);
    await choose(page, api, t('routines.layout.landscape'), 3);
    await expect(region.getByLabel(t('routines.layout.landscape'))).toBeChecked();
    expect(lastLayout(api)).toMatchObject({
      paper: { size: 'Letter', orientation: 'landscape' },
    });

    await region.getByLabel(t('routines.layout.paper'), { exact: true }).selectOption('custom');
    await expectSaved(page, api, 4);
    await expect(region.getByLabel(t('routines.layout.width'))).toHaveValue('279.4');
    await region.getByLabel(t('routines.layout.width')).fill('100');
    await region.getByLabel(t('routines.layout.height')).fill('150');
    await region.getByRole('button', { name: t('routines.layout.applySize') }).click();
    await expectSaved(page, api, 5);
    expect(lastLayout(api)).toMatchObject({
      paper: { size: 'custom', widthMm: 100, heightMm: 150 },
    });
  });

  test('colour mode, options and cards per page', async ({ page }) => {
    const api = await withPreview(page);
    const region = layoutRegion(page);
    await choose(page, api, t('routines.layout.bw'), 2);
    await expect(region.getByLabel(t('routines.layout.bw'))).toBeChecked();
    await choose(page, api, t('routines.layout.cutLines'), 3);
    await expect(region.getByLabel(t('routines.layout.cutLines'))).not.toBeChecked();
    await choose(page, api, t('routines.layout.template.cutOutCards'), 4);
    await region.getByLabel(t('routines.layout.cardsPerPage')).selectOption('6');
    await expectSaved(page, api, 5);
    expect(lastEdit(api)?.edit).toEqual({
      op: 'set-layout',
      layout: {
        template: 'cut-out-cards',
        paper: { size: 'A4', orientation: 'portrait' },
        options: { colourMode: 'bw', cutLines: false, cardsPerPage: 6 },
      },
    });
  });

  test('axe: no violations on the layout picker and the preview', async ({ page }) => {
    await withPreview(page);
    await expect(previewPages(page)).toHaveCount(2);
    const { violations } = await new AxeBuilder({ page })
      .include('.routine-editor-print')
      .withTags(WCAG_AA)
      .analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
  });
});

test.describe('criterion 3: default paper from the locale', () => {
  test('marks A4 as the nl-BE default and puts the routine back on it', async ({ page }) => {
    const api = await withPreview(page);
    const region = layoutRegion(page);
    const paper = region.getByLabel(t('routines.layout.paper'), { exact: true });
    await expect(paper.locator('option[value="A4"]')).toHaveText('A4 (standaard)');
    const useDefault = region.getByRole('button', {
      name: 'Standaardpapier gebruiken (A4, staand)',
    });
    await expect(useDefault).toHaveCount(0);

    await paper.selectOption('A5');
    await expectSaved(page, api, 2);
    await useDefault.click();
    await expectSaved(page, api, 3);
    expect(lastLayout(api)).toMatchObject({ paper: { size: 'A4', orientation: 'portrait' } });
    await expect(useDefault).toHaveCount(0);
  });
});
