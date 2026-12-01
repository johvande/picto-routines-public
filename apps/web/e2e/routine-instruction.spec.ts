import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { cardLabels, openChangeBySentence } from './cards';
import { CHILD_ID, ROUTINE_ID, fakeApi } from './fake-api';

// S-30 acceptance criterion 2 on phone and desktop: the parent types "same as yesterday, but
// swimming after school", sees the change as a diff, and apply stores a new version. Cancel
// stores nothing. Every API call is answered by the fakes (e2e/fake-api.ts), which start with
// a saved routine of two versions; the fake model adds "Zwemles" at 16:00 after step 2.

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

const editorUrl = `/routines/${ROUTINE_ID}?child=${CHILD_ID}`;
const labels = cardLabels;
const INSTRUCTION = 'Zelfde als gisteren, maar zwemmen na school';

async function propose(page: Page) {
  await page.goto(editorUrl);
  await expect(labels(page).first()).toHaveText('Wakker worden');
  await openChangeBySentence(page);
  await page.getByLabel(t('routines.instruction.label')).fill(INSTRUCTION);
  await page.getByRole('button', { name: t('routines.instruction.submit') }).click();
  const diff = page.getByRole('region', { name: t('routines.instruction.diffTitle') });
  await expect(diff).toBeVisible();
  return diff;
}

test('shows the change as a diff, and apply stores a new version', async ({ page }) => {
  const api = await fakeApi(page, { saved: true });
  const diff = await propose(page);
  await expect(diff.getByRole('listitem')).toHaveText(['Nieuwe stap: Zwemles']);
  // Nothing is stored before apply; the steps on screen are still version 2.
  expect(api.versions).toHaveLength(2);
  expect(api.patchProposals).toEqual([{ baseVersion: 2, instruction: INSTRUCTION }]);
  await expect(labels(page)).toHaveCount(3);
  await expectNoAxeViolations(page);

  await diff.getByRole('button', { name: t('routines.instruction.apply') }).click();
  await expect(page.getByText('Wijziging bewaard (versie 3).')).toBeVisible();
  await expect(labels(page)).toHaveText([
    'Wakker worden',
    'Tanden poetsen',
    'Zwemles',
    'Piano oefenen',
  ]);
  expect(api.versions).toHaveLength(3);
  expect(api.patchApplies).toHaveLength(1);
  expect(api.patchApplies[0]?.baseVersion).toBe(2);
  // Untouched steps of the stored version are byte-identical to the version before.
  const [v2, v3] = [api.versions[1]!, api.versions[2]!];
  for (const id of ['s1', 's2', 's3']) {
    expect(JSON.stringify(v3.steps.find((s) => s.id === id))).toBe(
      JSON.stringify(v2.steps.find((s) => s.id === id)),
    );
  }
  await expectNoAxeViolations(page);
});

test('cancel drops the change and stores nothing', async ({ page }) => {
  const api = await fakeApi(page, { saved: true });
  const diff = await propose(page);
  await diff.getByRole('button', { name: t('routines.instruction.cancel') }).click();
  await expect(diff).toBeHidden();
  expect(api.versions).toHaveLength(2);
  expect(api.patchApplies).toEqual([]);
});

test('works with the keyboard only', async ({ page }) => {
  const api = await fakeApi(page, { saved: true });
  await page.goto(editorUrl);
  await expect(labels(page).first()).toHaveText('Wakker worden');
  const change = page.getByRole('button', { name: t('routines.instruction.title'), exact: true });
  await change.focus();
  await page.keyboard.press('Enter');
  await expect(change).toHaveAttribute('aria-expanded', 'true');
  const field = page.getByLabel(t('routines.instruction.label'));
  await field.focus();
  await page.keyboard.type(INSTRUCTION);
  // WebKit's Tab skips buttons by default, so the button gets focus like in the other specs.
  await page.getByRole('button', { name: t('routines.instruction.submit') }).focus();
  await page.keyboard.press('Enter');
  const apply = page.getByRole('button', { name: t('routines.instruction.apply') });
  await expect(apply).toBeVisible();
  await apply.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Wijziging bewaard (versie 3).')).toBeVisible();
  expect(api.versions).toHaveLength(3);
});
