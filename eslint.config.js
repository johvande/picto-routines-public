import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const i18nHint = 'Put user-facing text in packages/i18n/messages and render it with react-intl.';
const textAttributes =
  'alt|title|placeholder|label|aria-label|aria-description|aria-placeholder|aria-roledescription|aria-valuetext';

const jsxChild = ':matches(JSXElement, JSXFragment) > JSXExpressionContainer';
const textAttribute = `JSXAttribute[name.name=/^(${textAttributes})$/]`;

const noJsxTextLiterals = [
  { selector: 'JSXText[value=/\\S/]', message: `JSX text literal. ${i18nHint}` },
  {
    selector: `${jsxChild} > Literal[value=/\\S/]`,
    message: `String literal as JSX child. ${i18nHint}`,
  },
  {
    selector: `${jsxChild} > TemplateLiteral`,
    message: `Template literal as JSX child. ${i18nHint}`,
  },
  {
    // Empty values stay allowed: alt="" marks a decorative image.
    selector: `${textAttribute} > Literal[value=/\\S/], ${textAttribute} > JSXExpressionContainer > :matches(Literal[value=/\\S/], TemplateLiteral)`,
    message: `Literal text in a user-facing attribute. ${i18nHint}`,
  },
];

const betterAuthHint =
  'Use AuthService from apps/api/src/modules/accounts/index.ts; only the accounts module imports Better Auth.';
const betterAuthSource = '/^(better-auth($|\\u002F)|@better-auth\\u002F)/';
const authModule = 'apps/api/src/modules/accounts/**';

// no-restricted-imports does not see import(); this covers dynamic imports of Better Auth.
const noDynamicBetterAuthImport = [
  {
    selector: `ImportExpression[source.value=${betterAuthSource}], ImportExpression > TemplateLiteral[quasis.0.value.raw=${betterAuthSource}]`,
    message: `Dynamic import of Better Auth. ${betterAuthHint}`,
  },
];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/',
      '**/dist/',
      '**/coverage/',
      '**/.turbo/',
      '**/playwright-report/',
      '**/test-results/',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{js,mjs,cjs,ts}'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // No hard-coded UI text (I18N-02): user-facing strings come from
    // packages/i18n message files. Tested in packages/config.
    files: ['**/*.tsx'],
    ignores: ['packages/i18n/**'],
    rules: {
      'no-restricted-syntax': ['error', ...noJsxTextLiterals],
    },
  },
  {
    // Better Auth stays inside the API accounts module; everyone else uses AuthService
    // (ADR-0083 point 9). Tested in packages/config.
    files: ['**/*.{js,mjs,cjs,ts,tsx}'],
    ignores: [authModule],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['better-auth', 'better-auth/*', '@better-auth/*'],
              message: betterAuthHint,
            },
          ],
        },
      ],
    },
  },
  {
    // Same boundary for import(). A later no-restricted-syntax entry replaces an earlier one
    // for the same file, so .tsx files outside packages/i18n get both lists in one entry.
    files: ['**/*.{js,mjs,cjs,ts}', 'packages/i18n/**/*.tsx'],
    ignores: [authModule],
    rules: {
      'no-restricted-syntax': ['error', ...noDynamicBetterAuthImport],
    },
  },
  {
    files: ['**/*.tsx'],
    ignores: [authModule, 'packages/i18n/**'],
    rules: {
      'no-restricted-syntax': ['error', ...noJsxTextLiterals, ...noDynamicBetterAuthImport],
    },
  },
  prettier,
);
