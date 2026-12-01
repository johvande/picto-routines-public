import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { CHILD_ID, FAKE_PDF, fakeApi } from './fake-api';

// S-25 acceptance criteria on phone and desktop:
// 1. Export stores the PDF (the API's export route) and downloads it; the "print at 100
//    percent" hint is shown.
// 2. PWA manifest and service worker; saved PDFs are viewable and printable offline
//    (Chromium: Playwright runs service workers in Chromium only).
// 3. Typed input to PDF in under 60 seconds for the Lukas example, measured here from typing
//    to the finished download. The API is the route fake (e2e/fake-api.ts): this measures the
//    web app's part. The API part with the real renderer is measured in
//    packages/renderer/src/export/export-route.integration.test.ts; the model is not called in
//    either (open question S25-3).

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
const LUKAS =
  'Ochtend voor Lukas: opstaan, plassen, aankleden, ontbijt, tanden poetsen, jas aan, fiets naar school';
const BUDGET_MS = 60_000;

const exportRegion = (page: Page) => page.getByRole('region', { name: t('routines.export.title') });

/**
 * Types the Lukas example, makes the routine, exports and waits for the download. The clock
 * starts after the editor page has loaded. The waits and the test time allow the whole budget,
 * so a slow run fails on the budget assertion, not on a default timeout.
 */
async function typeAndExport(page: Page) {
  test.setTimeout(BUDGET_MS + 30_000);
  await page.goto(`/routines/new?child=${CHILD_ID}`);
  const started = Date.now();
  await page.getByLabel(t('routines.editor.text')).fill(LUKAS);
  await page.getByRole('button', { name: t('routines.editor.submit') }).click();
  const region = exportRegion(page);
  await expect(region).toBeVisible({ timeout: BUDGET_MS });
  const download = page.waitForEvent('download', { timeout: BUDGET_MS });
  await region.getByRole('button', { name: t('routines.export.button') }).click();
  const file = await download;
  const path = await file.path();
  const elapsed = Date.now() - started;
  return { file, bytes: readFileSync(path), elapsed };
}

test.describe('criterion 1 and 3: export, download, hint, time budget', () => {
  test('downloads the PDF of the version on screen within 60 s, with the 100 percent hint', async ({
    page,
  }) => {
    const api = await fakeApi(page);
    const { file, bytes, elapsed } = await typeAndExport(page);
    expect(api.exports).toEqual([1]);
    expect(file.suggestedFilename()).toBe('Ochtend.pdf');
    expect(bytes.equals(FAKE_PDF)).toBe(true);
    expect(elapsed).toBeLessThan(BUDGET_MS);
    test.info().annotations.push({ type: 'typed-input-to-pdf-ms', description: String(elapsed) });
    console.log(`S-25 typed input to PDF download (${test.info().project.name}): ${elapsed} ms`);

    const region = exportRegion(page);
    await expect(region.getByText(t('routines.export.hint'))).toBeVisible();
    await expect(
      region.getByRole('button', { name: t('routines.export.button') }),
    ).toHaveAccessibleDescription(t('routines.export.hint'));
    // Kept on this device where Cache Storage works; downloaded in every case.
    // The download starts before the copy for this device is stored, so the status can still
    // say "PDF maken..." for a moment: wait for the final text instead of reading it once.
    const done = [t('routines.export.done'), t('routines.export.doneNotSaved')];
    const status = region.getByRole('status');
    await expect.poll(async () => done.includes((await status.textContent()) ?? '')).toBe(true);
    const axe = await new AxeBuilder({ page }).include('.export-panel').withTags(WCAG_AA).analyze();
    expect(axe.violations).toEqual([]);
  });

  test('names the fix when the routine cannot print yet', async ({ page }) => {
    await fakeApi(page, { previewRefusal: 'unresolved-steps' });
    await page.route('**/exports', (route) =>
      route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'render-refused', reason: 'unresolved-steps' }),
      }),
    );
    await page.goto(`/routines/new?child=${CHILD_ID}`);
    await page.getByLabel(t('routines.editor.text')).fill(LUKAS);
    await page.getByRole('button', { name: t('routines.editor.submit') }).click();
    const region = exportRegion(page);
    await region.getByRole('button', { name: t('routines.export.button') }).click();
    await expect(region.getByRole('alert')).toHaveText(t('routines.export.error.unresolvedSteps'));
  });
});

test.describe('criterion 2: PWA, saved PDFs offline', () => {
  test.use({ serviceWorkers: 'allow' });

  test('has a linked manifest', async ({ page }) => {
    await fakeApi(page);
    await page.goto('/');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
      'href',
      '/manifest.webmanifest',
    );
    const manifest = await page.request.get('/manifest.webmanifest');
    expect(await manifest.json()).toMatchObject({ start_url: '/', display: 'standalone' });
  });

  test('registers the service worker', async ({ page }) => {
    test.skip(test.info().project.name.startsWith('webkit'), 'service workers: Chromium only');
    await fakeApi(page);
    await page.goto('/');
    await page.waitForFunction(async () => (await navigator.serviceWorker.ready).active !== null);
  });

  test('opens the saved list and the saved PDF without a network', async ({ page, context }) => {
    test.skip(test.info().project.name.startsWith('webkit'), 'service workers: Chromium only');
    await fakeApi(page);
    await typeAndExport(page);
    await expect(exportRegion(page).getByRole('status')).toHaveText(t('routines.export.done'));

    await page.goto('/saved');
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    // Once more under the service worker, so it keeps every file of the page.
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('saved.title'));

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('saved.title'));
    const open = page.getByRole('link', { name: t('saved.open') });
    await expect(open).toHaveCount(1);
    await expect(page.locator('.saved-pdfs li p').first()).toContainText('Ochtend');
    const href = await open.getAttribute('href');
    expect(href).toMatch(/^\/saved-pdfs\/[0-9a-f-]{36}\.pdf$/);
    const served = await page.evaluate(async (url) => {
      const res = await fetch(url);
      const text = new TextDecoder('latin1').decode(await res.arrayBuffer());
      return { status: res.status, type: res.headers.get('content-type'), head: text.slice(0, 5) };
    }, href!);
    expect(served).toEqual({ status: 200, type: 'application/pdf', head: '%PDF-' });
    await expect(page.getByText(t('routines.export.hint'))).toBeVisible();
    const axe = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
    expect(axe.violations).toEqual([]);

    // Removing it here removes the copy on this device.
    await page.getByRole('button', { name: t('saved.remove') }).click();
    await expect(page.getByText(t('saved.empty'))).toBeVisible();
    await context.setOffline(false);
  });
});
