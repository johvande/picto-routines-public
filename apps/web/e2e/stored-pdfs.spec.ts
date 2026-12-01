import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { CHILD_ID, fakeApi } from './fake-api';

// Issue #68: list the stored PDFs of a child on the server, open/download through the signed
// file route, delete after a confirm step (keyboard), and drop the copy on this device.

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
const SAVED_PDFS_CACHE = 'picto-saved-pdfs-v1';
const PDF_ID = '5d0f0f0e-0000-4000-8000-000000000002';
const PDF_URL = `/v1/pdf-files/${PDF_ID}?e=1999999999&s=test-signature`;
const pageUrl = `/children/${CHILD_ID}/pdfs`;

async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

const savedOnDevice = (page: Page) =>
  page.evaluate(
    async ({ cache, id }) => {
      const store = await caches.open(cache);
      return (await store.match(`/saved-pdfs/${id}.pdf`)) !== undefined;
    },
    { cache: SAVED_PDFS_CACHE, id: PDF_ID },
  );

test.describe('stored PDFs of a child', () => {
  test('lists the PDF with open and download on the signed file route', async ({ page }) => {
    await fakeApi(page, { saved: true });
    await page.goto(pageUrl);
    await expect(
      page.getByRole('heading', { level: 1, name: t('storedPdfs.title') }),
    ).toBeVisible();
    await expect(page.getByText(/Ochtend, versie 2, 1 pagina/)).toBeVisible();
    await expect(page.getByText(/1 kB/)).toBeVisible();
    const open = page.getByRole('link', { name: t('storedPdfs.open') });
    await expect(open).toHaveAttribute('href', PDF_URL);
    await expect(open).toHaveAttribute('target', '_blank');
    await expect(page.getByRole('link', { name: t('storedPdfs.download') })).toHaveAttribute(
      'download',
      'Ochtend.pdf',
    );
    await expectNoAxeViolations(page);
  });

  test("downloads under the routine title, not the route's routine.pdf", async ({ page }) => {
    await fakeApi(page, { saved: true });
    await page.goto(pageUrl);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: t('storedPdfs.download') }).click(),
    ]);
    expect(download.suggestedFilename()).toBe('Ochtend.pdf');
  });

  test('deletes after a confirm step, keyboard only, and drops the device copy', async ({
    page,
  }) => {
    const api = await fakeApi(page, { saved: true });
    await page.goto(pageUrl);
    await page.evaluate(
      async ({ cache, id }) => {
        const store = await caches.open(cache);
        await store.put(
          `/saved-pdfs/${id}.pdf`,
          new Response('x', { headers: { 'content-type': 'application/pdf' } }),
        );
        await store.put(
          '/saved-pdfs/index.json',
          new Response(
            JSON.stringify([
              {
                id,
                title: 'Ochtend',
                version: 2,
                pageCount: 1,
                savedAt: '2026-11-01T08:00:00.000Z',
              },
            ]),
            { headers: { 'content-type': 'application/json' } },
          ),
        );
      },
      { cache: SAVED_PDFS_CACHE, id: PDF_ID },
    );
    expect(await savedOnDevice(page)).toBe(true);

    const del = page.getByRole('button', { name: t('storedPdfs.delete') });
    await del.focus();
    await del.press('Enter');
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('van de server verwijderen');
    await expectNoAxeViolations(page);
    await confirm.getByRole('button', { name: t('storedPdfs.deleteCancel') }).press('Enter');
    expect(api.pdfDeletes).toEqual([]);
    expect(await savedOnDevice(page)).toBe(true);

    await del.press('Enter');
    await page.getByRole('button', { name: t('storedPdfs.deleteYes') }).press('Enter');
    await expect(page.getByRole('status')).toHaveText(t('storedPdfs.deleted'));
    await expect(page.getByText(t('storedPdfs.empty'))).toBeVisible();
    expect(api.pdfDeletes).toEqual([PDF_ID]);
    expect(api.storedPdfs).toEqual([]);
    expect(await savedOnDevice(page)).toBe(false);
    await expectNoAxeViolations(page);
  });

  test('is linked from the child ready screen and the saved-routines list', async ({ page }) => {
    await fakeApi(page, { saved: true });
    await page.goto(`/children/${CHILD_ID}/start`);
    await page.getByRole('link', { name: /Bewaarde PDF/ }).click();
    await expect(page).toHaveURL(pageUrl);
    await page.goto(`/children/${CHILD_ID}/routines`);
    await page.getByRole('link', { name: t('library.storedPdfs') }).click();
    await expect(page).toHaveURL(pageUrl);
  });
});
