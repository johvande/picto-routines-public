// Proves the root ESLint config keeps Better Auth inside the API accounts module
// (ADR-0083 point 9: callers use AuthService and never import Better Auth).
import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const eslint = new ESLint({ cwd: repoRoot });

async function restrictedImportErrors(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === 'no-restricted-imports')
    .map((m) => m.message);
}

// Cold ESLint start on CI runners can exceed the 5 s default.
describe('Better Auth import boundary', { timeout: 20_000 }, () => {
  it.each([
    ["import { betterAuth } from 'better-auth';", 'apps/api/src/modules/routines/x.ts'],
    ["import { magicLink } from 'better-auth/plugins/magic-link';", 'apps/api/src/app.ts'],
    ["import { passkey } from '@better-auth/passkey';", 'apps/api/src/modules/symbols/x.ts'],
    ["import { createAuthClient } from 'better-auth/client';", 'apps/web/src/features/x.ts'],
    ["import { betterAuth } from 'better-auth';", 'packages/llm/src/x.ts'],
  ])('fails on `%s` in %s', async (code, file) => {
    expect(await restrictedImportErrors(code, file)).toHaveLength(1);
  });

  it('allows Better Auth inside the accounts module', async () => {
    const code = "import { betterAuth } from 'better-auth';\nexport const a = betterAuth;";
    expect(
      await restrictedImportErrors(code, 'apps/api/src/modules/accounts/better-auth.ts'),
    ).toEqual([]);
  });

  it('allows the accounts module interface elsewhere', async () => {
    const code =
      "import { createAccounts } from './modules/accounts/index.js';\nexport { createAccounts };";
    expect(await restrictedImportErrors(code, 'apps/api/src/server.ts')).toEqual([]);
  });
});

async function syntaxErrors(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? [])
    .filter((m) => m.ruleId === 'no-restricted-syntax')
    .map((m) => m.message);
}

const dynamicImport = (messages: string[]) => messages.filter((m) => m.includes('AuthService'));
const jsxText = (messages: string[]) => messages.filter((m) => m.includes('packages/i18n'));

describe('Better Auth dynamic import boundary', { timeout: 20_000 }, () => {
  it.each([
    ["export const m = await import('better-auth');", 'apps/api/src/modules/routines/x.ts'],
    ["export const m = import('better-auth/plugins/magic-link');", 'apps/api/src/app.ts'],
    ["export const m = import('@better-auth/passkey');", 'apps/api/src/modules/symbols/x.ts'],
    ['export const m = import(`better-auth/client`);', 'apps/web/src/features/x.ts'],
    ["export const m = import('better-auth');", 'packages/llm/src/x.js'],
    ["export const m = import('better-auth');", 'packages/i18n/src/x.tsx'],
  ])('fails on `%s` in %s', async (code, file) => {
    expect(dynamicImport(await syntaxErrors(code, file))).toHaveLength(1);
  });

  it('allows a dynamic import inside the accounts module', async () => {
    const code = "export const m = import('better-auth');";
    expect(await syntaxErrors(code, 'apps/api/src/modules/accounts/better-auth.ts')).toEqual([]);
  });

  it('allows other dynamic imports', async () => {
    const code = "export const m = import('./better-auth-notes.js');\nexport const n = import(x);";
    expect(await syntaxErrors(code, 'apps/api/src/app.ts')).toEqual([]);
  });

  it('keeps the JSX text literal rule in .tsx files next to the import ban', async () => {
    const code = [
      "export const m = import('better-auth/client');",
      'export const A = () => <p>Hallo</p>;',
    ].join('\n');
    const messages = await syntaxErrors(code, 'apps/web/src/features/x.tsx');
    expect(dynamicImport(messages)).toHaveLength(1);
    expect(jsxText(messages)).toHaveLength(1);
  });

  it('still allows JSX text in packages/i18n', async () => {
    const code = 'export const A = () => <p>Hallo</p>;';
    expect(await syntaxErrors(code, 'packages/i18n/src/x.tsx')).toEqual([]);
  });
});
