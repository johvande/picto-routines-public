import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// S-33 acceptance criteria in the web app, on phone and desktop:
// 1. One ZIP with routines (JSON), PDFs and photos: the download button saves picto-export.zip.
// 2. Account deletion, after a confirm step where the parent types their address, keyboard
//    only, axe clean; the PDFs kept in this browser are cleared after the server deleted.
//    Without a login from the last 10 minutes (S33-9) the page says why and mails a new link.
// The API is faked here (the API tests cover the ZIP contents and the purge).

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
const EMAIL = 'ouder@example.org';
const SAVED_PDFS_CACHE = 'picto-saved-pdfs-v1';
// An empty ZIP: just the end of central directory record.
const EMPTY_ZIP = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...new Array<number>(18).fill(0)]);

async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

async function fakeAccountApi(page: Page) {
  const calls = { exports: 0, deletes: [] as unknown[] };
  await page.route('**/v1/auth/me', (route) =>
    route.fulfill({ json: { user: { id: 'u1', email: EMAIL, emailVerified: true } } }),
  );
  await page.route('**/v1/account/export', (route) => {
    calls.exports += 1;
    return route.fulfill({
      status: 200,
      headers: {
        'content-type': 'application/zip',
        'content-disposition': 'attachment; filename="picto-export.zip"',
      },
      body: EMPTY_ZIP,
    });
  });
  await page.route('**/v1/account/delete', (route) => {
    const body = route.request().postDataJSON() as { confirmEmail?: string };
    calls.deletes.push(body);
    if (body.confirmEmail?.toLowerCase() !== EMAIL) {
      return route.fulfill({ status: 400, json: { error: 'confirmation-mismatch' } });
    }
    return route.fulfill({ json: { deleted: true, confirmationSent: true } });
  });
  return calls;
}

const savedPdfsOnDevice = (page: Page) =>
  page.evaluate((name) => caches.has(name), SAVED_PDFS_CACHE);

test('criterion 1: downloads one ZIP of the parent data', async ({ page }) => {
  const calls = await fakeAccountApi(page);
  await page.goto('/settings/account');
  await expect(page.getByRole('heading', { level: 1, name: t('account.title') })).toBeVisible();
  await expectNoAxeViolations(page);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: t('account.export.button') }).click();
  expect((await download).suggestedFilename()).toBe('picto-export.zip');
  await expect(page.getByRole('status').first()).toHaveText(
    t('account.export.done').replace('{file}', 'picto-export.zip'),
  );
  expect(calls.exports).toBe(1);
});

test('criterion 2: deletes after the typed confirmation, keyboard only', async ({ page }) => {
  const calls = await fakeAccountApi(page);
  await page.goto('/settings/account');
  // A PDF kept on this device (S-25) must be gone after the deletion.
  await page.evaluate(async (name) => {
    const cache = await caches.open(name);
    await cache.put('/saved-pdfs/index.json', new Response('[]'));
  }, SAVED_PDFS_CACHE);
  expect(await savedPdfsOnDevice(page)).toBe(true);

  const start = page.getByRole('button', { name: t('account.delete.start') });
  await start.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText(EMAIL);
  const field = page.getByRole('textbox', { name: t('account.delete.emailLabel'), exact: true });
  await expect(field).toBeFocused();
  await expectNoAxeViolations(page);

  // Cancel closes the step and deletes nothing. (WebKit's Tab skips buttons by default, so
  // the buttons get focus directly, like the other specs.)
  await dialog.getByRole('button', { name: t('account.delete.cancel') }).press('Enter');
  await expect(dialog).toHaveCount(0);
  expect(calls.deletes).toEqual([]);

  // A wrong address is refused and said so.
  await start.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type('iemand@example.org');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveText(t('account.delete.mismatch'));
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expectNoAxeViolations(page);
  expect(await savedPdfsOnDevice(page)).toBe(true);

  await field.fill('');
  await field.focus();
  await page.keyboard.type(EMAIL);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('account.deleted.title'));
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await expect(page.getByText(t('account.deleted.emailSent'))).toBeVisible();
  await expect(page.getByText(t('account.deleted.otherDevices'))).toBeVisible();
  expect(calls.deletes).toEqual([{ confirmEmail: 'iemand@example.org' }, { confirmEmail: EMAIL }]);
  expect(await savedPdfsOnDevice(page)).toBe(false);
  await expectNoAxeViolations(page);
});

test('criterion 2: a login older than 10 minutes is refused and a new link is offered (S33-9)', async ({
  page,
}) => {
  await fakeAccountApi(page);
  // The session is older than 10 minutes: the API refuses before it looks at the address.
  const deletes: unknown[] = [];
  await page.route('**/v1/account/delete', (route) => {
    deletes.push(route.request().postDataJSON());
    return route.fulfill({ status: 403, json: { error: 'fresh-login-required' } });
  });
  const links: unknown[] = [];
  await page.route('**/v1/auth/sign-in/magic-link', (route) => {
    links.push(route.request().postDataJSON());
    return route.fulfill({ json: { status: true } });
  });
  await page.goto('/settings/account');
  await page.evaluate(async (name) => {
    const cache = await caches.open(name);
    await cache.put('/saved-pdfs/index.json', new Response('[]'));
  }, SAVED_PDFS_CACHE);

  const start = page.getByRole('button', { name: t('account.delete.start') });
  await start.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type(EMAIL);
  await page.keyboard.press('Enter');

  const message = t('account.delete.freshLogin').replace(
    '{minutes, plural, one {# minuut} other {# minuten}}',
    '10 minuten',
  );
  await expect(page.getByRole('alert')).toHaveText(message);
  const field = page.getByRole('textbox', { name: t('account.delete.emailLabel'), exact: true });
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  const send = page.getByRole('button', { name: t('account.delete.freshLoginSend') });
  await expect(send).toBeFocused();
  await expectNoAxeViolations(page);

  await page.keyboard.press('Enter');
  await expect(page.getByRole('alertdialog').getByRole('status')).toHaveText(
    t('account.delete.freshLoginSent').replace('{email}', EMAIL),
  );
  expect(links).toEqual([{ email: EMAIL }]);
  expect(deletes).toEqual([{ confirmEmail: EMAIL }]);
  // Nothing was deleted, here or on the server.
  expect(await savedPdfsOnDevice(page)).toBe(true);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('account.title'));
  await expectNoAxeViolations(page);
});
