// Proves the root ESLint config rejects hard-coded UI text in JSX outside
// packages/i18n (I18N-02, S-02).
import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const eslint = new ESLint({ cwd: repoRoot });

async function restrictedSyntaxErrors(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === 'no-restricted-syntax')
    .map((m) => m.message);
}

const webFile = 'apps/web/src/Example.tsx';

// Cold ESLint start on CI runners can exceed the 5 s default (flaky in S-05 CI).
describe('no JSX text literals', { timeout: 20_000 }, () => {
  it.each([
    ['JSX text', 'export const A = () => <p>Goedemorgen</p>;'],
    ['a string child', "export const A = () => <p>{'Goedemorgen'}</p>;"],
    ['a template child', 'export const A = () => <p>{`Goedemorgen`}</p>;'],
    ['text in a fragment', 'export const A = () => <>Goedemorgen</>;'],
    ['an aria-label literal', 'export const A = () => <button aria-label="Sluiten" />;'],
    ['an alt literal in braces', "export const A = () => <img alt={'Tandenborstel'} />;"],
    ['a placeholder literal', 'export const A = () => <input placeholder="Typ hier" />;'],
  ])('fails on %s outside packages/i18n', async (_label, code) => {
    expect(await restrictedSyntaxErrors(code, webFile)).toHaveLength(1);
  });

  it.each([
    [
      'a message component',
      'import { M } from \'./m\';\nexport const A = () => <p><M id="app.title" /></p>;',
    ],
    [
      'whitespace and a space literal',
      "export const A = (p: { n: string }) => <p>\n  {p.n}{' '}{p.n}\n</p>;",
    ],
    [
      'non-text attributes',
      'export const A = () => <div className="card" data-testid={\'card\'} role="list" />;',
    ],
    ['a decorative image', 'export const A = () => <img alt="" src="/a.svg" />;'],
  ])('passes on %s', async (_label, code) => {
    expect(await restrictedSyntaxErrors(code, webFile)).toEqual([]);
  });

  it('applies to any package, not only apps/web', async () => {
    const code = 'export const A = () => <p>Hello</p>;';
    expect(await restrictedSyntaxErrors(code, 'packages/renderer/src/Example.tsx')).toHaveLength(1);
  });

  it('allows text literals inside packages/i18n', async () => {
    const code = 'export const A = () => <p>Hello</p>;';
    expect(await restrictedSyntaxErrors(code, 'packages/i18n/src/Example.tsx')).toEqual([]);
  });
});
