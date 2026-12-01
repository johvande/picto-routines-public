import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { card, cards, currentPicto, openMoreOptions } from './cards';
import { CHILD_ID, fakeApi } from './fake-api';

// S-26 on phone and desktop (Chromium and WebKit): the parent uses their own photo for a step.
// 1. Upload with crop: the photo is chosen on the device, cropped with sliders (keyboard only)
//    and sent as a re-encoded JPEG, without the file name and without the photo's metadata.
// 2. The step shows the photo through its signed URL; the edit is a `set-photo` version.
// 3. An own photo can be chosen again or deleted. The dialog has no axe violations.
// Every API call is answered by the fakes (e2e/fake-api.ts).

const nl = (
  JSON.parse(
    readFileSync(new URL('../../../packages/i18n/messages/nl.json', import.meta.url), 'utf8'),
  ) as { messages: Record<string, string> }
).messages;
const t = (id: string, values: Record<string, string> = {}): string => {
  const text = nl[id];
  if (text === undefined) throw new Error(`missing message ${id}`);
  return Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), text);
};
const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const OWN = '3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c';
/** Text in the test photo's metadata; it must not reach the API. */
const SECRET = 'Kerkstraat 12, Gent';

const dialog = (page: Page) => page.getByRole('dialog');

/** A 300 by 200 RGB PNG with a text chunk, made here so no file is downloaded. */
function testPhoto(): Buffer {
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.from(type, 'latin1');
    return Buffer.concat([u32(data.length), head, data, u32(crc32(Buffer.concat([head, data])))]);
  };
  const [w, h] = [300, 200];
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x80);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', Buffer.concat([u32(w), u32(h), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('tEXt', Buffer.from(`Location\0${SECRET}`, 'latin1')),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function withSteps(page: Page, options: Parameters<typeof fakeApi>[1] = {}) {
  const api = await fakeApi(page, options);
  await page.goto(`/routines/new?child=${CHILD_ID}`);
  await page.getByLabel(t('routines.editor.text')).fill('opstaan, tanden poetsen, piano');
  await page.getByRole('button', { name: t('routines.editor.submit') }).click();
  await expect(cards(page)).toHaveCount(3);
  return api;
}

/** The own-photo button, under "Meer opties" in the step's open card. */
const photoButton = async (page: Page, label: string) =>
  (await openMoreOptions(page, label)).getByRole('button', {
    name: t('routines.steps.usePhoto'),
    exact: true,
  });

const openFor = async (page: Page, label: string) => {
  const open = await photoButton(page, label);
  await open.focus();
  await open.press('Enter');
  await expect(dialog(page)).toBeVisible();
};

test('upload with crop: a re-encoded JPEG without metadata, then shown on the step', async ({
  page,
}) => {
  const api = await withSteps(page);
  await openFor(page, 'Tanden poetsen');
  await expect(dialog(page).getByText(t('routines.photos.none'))).toBeVisible();

  await dialog(page)
    .getByLabel(t('routines.photos.file'))
    .setInputFiles({ name: 'onze-fiets.png', mimeType: 'image/png', buffer: testPhoto() });
  const zoom = dialog(page).getByLabel(t('routines.photos.zoom'));
  await expect(zoom).toBeVisible();
  // Keyboard only: zoom in and move the square to the right.
  await zoom.focus();
  await zoom.press('ArrowRight');
  await dialog(page).getByLabel(t('routines.photos.moveX')).press('End');
  const { violations } = await new AxeBuilder({ page })
    .include('dialog')
    .withTags(WCAG_AA)
    .analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await dialog(page)
    .getByRole('button', { name: t('routines.photos.save') })
    .click();

  await expect(dialog(page)).toBeHidden();
  expect(api.uploads).toHaveLength(1);
  const upload = api.uploads[0]!;
  expect(upload.contentType).toBe('image/jpeg');
  expect([...upload.body.subarray(0, 2)]).toEqual([0xff, 0xd8]);
  expect(upload.body.includes(Buffer.from(SECRET, 'latin1'))).toBe(false);
  expect(upload.body.includes(Buffer.from('onze-fiets', 'latin1'))).toBe(false);

  await expect.poll(() => api.edits.length).toBe(1);
  expect(api.edits[0]?.edit).toMatchObject({ op: 'set-photo', stepId: 's2' });
  const step = card(page, 'Tanden poetsen');
  // On the card's button and as the current picture of the card, still open.
  await expect(step.locator('img').first()).toHaveAttribute(
    'src',
    /^\/v1\/photo-files\/[0-9a-f-]{36}\?e=/,
  );
  await expect(currentPicto(step)).toContainText(t('routines.steps.ownPhoto'));
});

test('closing the picker while a photo uploads does not put it on the step', async ({ page }) => {
  let release = () => {};
  const uploadGate = new Promise<void>((resolve) => (release = resolve));
  const api = await withSteps(page, { uploadGate });
  await openFor(page, 'Tanden poetsen');
  await dialog(page)
    .getByLabel(t('routines.photos.file'))
    .setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: testPhoto() });
  await dialog(page)
    .getByRole('button', { name: t('routines.photos.save') })
    .click();
  await expect.poll(() => api.uploads.length).toBe(1);
  await dialog(page)
    .getByRole('button', { name: t('routines.photos.close') })
    .click();
  await expect(dialog(page)).toBeHidden();
  const answered = page.waitForResponse((r) => r.url().endsWith('/photos') && r.status() === 201);
  release();
  // The upload answer arrives after the parent closed the picker: no edit follows.
  await answered;
  await page.waitForTimeout(300);
  expect(api.edits).toEqual([]);
  await expect(card(page, 'Tanden poetsen').locator('img[src^="/v1/photo-files/"]')).toHaveCount(0);
});

test('choose an own photo again, or delete one', async ({ page }) => {
  const api = await withSteps(page, { photos: [OWN] });
  await openFor(page, 'Opstaan');
  await dialog(page)
    .getByRole('button', { name: t('routines.photos.delete', { number: '1' }) })
    .click();
  await expect(dialog(page).getByText(t('routines.photos.none'))).toBeVisible();
  expect(api.photoDeletes).toEqual([OWN]);
  await dialog(page)
    .getByRole('button', { name: t('routines.photos.close') })
    .click();
  await expect(dialog(page)).toBeHidden();
  // Closing without a choice gives focus back to the button that opened the picker.
  await expect(await photoButton(page, 'Opstaan')).toBeFocused();
});

test('use an own photo from the list', async ({ page }) => {
  const api = await withSteps(page, { photos: [OWN] });
  await openFor(page, 'Opstaan');
  await dialog(page)
    .getByRole('button', { name: t('routines.photos.use', { number: '1' }) })
    .click();
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => api.edits.length).toBe(1);
  expect(api.edits[0]?.edit).toEqual({ op: 'set-photo', stepId: 's1', photoId: OWN });
  expect(api.uploads).toEqual([]);
});
