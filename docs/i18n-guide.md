# i18n guide

Decisions: I18N-01 to I18N-06, PDF-04, STT-02, C5.

## 1. Locale registry

`config/locales.json` lists the 22 Latin-script EU official languages (cs, da, de, en, es, et, fi, fr, ga, hr, hu, it, lt, lv, mt, nl, pl, pt, ro, sk, sl, sv) plus Greek (el) and Bulgarian (bg) as `smoke-test-only`.

Status flow: `disabled` > `internal` > `beta` > `enabled`. Text input and voice input are separate flags. To move a locale up:

1. UI strings translated (LLM draft allowed) and reviewed by a native speaker (I18N-02).
2. Concept labels and symbol keywords present for the MVP concept list.
3. Prompt examples for the locale added.
4. `llm` and `retrieval` evals pass the enable thresholds (docs/evals.md).
5. For voice: `stt` eval passes the WER threshold.
6. Johan signs off; the PR changes the flag and links the eval report.

Dutch (nl-BE) goes first. The default locale per language is a starting point; regional variants (nl-NL, fr-FR, de-DE, de-AT) reuse the language files with overrides.

## 2. UI messages

- ICU MessageFormat via FormatJS (picked in S-02: ICU-native, no extra ICU plugin as with i18next). `react-intl` in `apps/web`, `@formatjs/intl` (`createTranslator`) for the api and renderer. Files in `packages/i18n/messages/<language>.json`.
- Keys are semantic (`editor.step.swapSymbol`), never English sentences.
- Plurals, gender and select through ICU. Never concatenate strings.
- Each message file has a `_meta` block with review status per key: `draft-llm`, `reviewed`. File shape: `{ "_meta": { "language": "nl", "review": { "<key>": "draft-llm" } }, "messages": { "<key>": "<ICU message>" } }`.
- Dutch (`nl.json`) is the source file and holds every key; the `MessageId` type is generated from it. Other languages fall back to Dutch per key. Tests in `packages/i18n` check key parity, review status and ICU syntax.
- ESLint rejects JSX text literals, string or template children and literal `alt`, `title`, `placeholder`, `label` and `aria-*` text in any `.tsx` outside `packages/i18n` (`eslint.config.js`, tested in `packages/config`).

## 3. Text handling

- NFC-normalise every text input at the API boundary (I18N-06).
- Search: case- and accent-insensitive, locale collation (PostgreSQL ICU collations), with special letters such as Maltese ħ, ġ, ż and Irish fadas handled.
- Sorting uses `Intl.Collator` in the UI and ICU collations in the database.
- No `[a-zA-Z]`, `\w` without the Unicode flag, or `toUpperCase()` without locale on user text.
- Email addresses (login, S-19): the domain part is converted to punycode (`node:url` `domainToASCII`) at the API boundary, so IDN domains such as `user@bücher.de` work and match `user@xn--bcher-kva.de`. Local parts outside ASCII (`zoë@example.be`, `ζωή@example.gr`) are **not allowed** (S19-5, decided by Johan on 31 Oct 2026; the auth library accepts only ASCII addresses):
  - The web login form blocks them before sending and shows `auth.login.errorEmailLocalPart` (nl and en, `draft-llm`).
  - The API refuses them on `POST /v1/auth/sign-in/magic-link` with `400 { "error": "email-local-part-not-ascii" }`. This code is stable; other invalid addresses keep `400 { "error": "invalid-email" }`.
- Child nicknames (S-20): NFC, trimmed like `String.prototype.trim`, 1 to 40 code points (not UTF-16 code units; the web form counts the same way). Control characters, line and paragraph separators and format characters (`\p{Cf}`: bidi marks, embeddings, overrides and isolates, zero-width characters) are refused by the API and by database checks. The web app shows every nickname inside `<bdi>`, so a nickname in another script direction cannot reorder the text around it.
- Time format, week start and default paper size come from CLDR for the locale, with user overrides (I18N-05). `resolveLocaleFormats(locale, overrides)` in `packages/i18n` reads the pinned `cldr-core` supplemental data (timeData, weekData, measurementData paperSize, likelySubtags), not the runtime's Intl data, so browser, api and renderer agree.

## 4. Fonts (PDF-04)

- Candidates: Andika, Atkinson Hyperlegible, Noto Sans. Story S-15 runs a coverage script over every character used by the 22 languages plus Greek and Cyrillic, and writes the result to `packages/renderer/fonts/coverage.md`.
- Default: the child-friendly font with full coverage; Noto Sans as fallback for missing glyphs.
- S-15 result: no child-friendly candidate covers Greek, so the rule as written gives Noto Sans as the default (`DEFAULT_FONT_ID` in `packages/renderer/src/fonts/manifest.ts`). Open question S15-1 asks whether Andika should be the default for Latin and Cyrillic. `pnpm --filter @picto/renderer fonts:coverage` checks the folder; `--write` regenerates it.
- Fonts are embedded as subsets in every PDF and bundled with the PWA. No system fonts.

## 5. Script and direction readiness (I18N-03, I18N-04)

- `packages/schema/examples/el-GR-smoke-test.routine.json` and `bg-BG-smoke-test.routine.json` run through validation, rendering and the smoke-scripts suite on every PR.
- CSS logical properties only; templates read `layout.direction` (only `ltr` ships).

## 6. Language detection (STT-02)

The account locale is the STT default; auto-detect only suggests a switch. Mixed Dutch and French (Brussels) is part of the Dutch eval set.
