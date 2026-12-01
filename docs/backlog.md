# MVP backlog

Ordered. Each story becomes one GitHub issue (template `.github/ISSUE_TEMPLATE/story.md`), one branch `story/<issue>-<slug>`, one PR whose body carries the acceptance criteria as a checklist. Johan reviews and merges. Work top to bottom; a story starts only when its dependencies are merged.

MVP goal: a Flemish parent types or says a routine in Dutch and prints a correct card set in under a minute, with saved routines per child. Release gates outside this backlog: symbol rights for the launch set (PIC-01, PIC-08), light privacy assessment before beta, full DPIA before paid launch, expert review before public beta (QA-05).

## Epics

| Epic | Name | Stories |
|---|---|---|
| E0 | Foundations and CI | S-01 to S-04 |
| E1 | Symbol library | S-05 to S-07 |
| E2 | Retrieval | S-08 to S-10 |
| E3 | LLM harness | S-11 to S-13 |
| E4 | Renderer and templates | S-14 to S-18 |
| E5 | Accounts, children and privacy | S-19 to S-21 |
| E6 | Editor flow | S-22 to S-26 |
| E7 | Voice input | S-27 to S-28 |
| E8 | Saved routines and edits | S-29 to S-30 |
| E9 | Evals | S-31 to S-32 |
| E10 | Data rights and ops | S-33 to S-35 |
| E11 | Web redesign | W-01 to W-05 |

## E0 Foundations and CI

### S-01 Monorepo scaffold with CI gates
As a developer, I want the monorepo and CI in place so that every later story lands behind the same gates.
Depends on: none. Decisions: DEV-01, DEV-03, PLT-02, BE-02.
- [ ] pnpm workspaces and Turborepo with `apps/web`, `apps/api`, `packages/*`, `evals`, `infra` per `docs/repo-layout.md`.
- [ ] TypeScript strict and `noUncheckedIndexedAccess` in a shared `tsconfig.base.json`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` run green on an empty hello-world in web and api.
- [ ] GitHub Actions workflow `ci.yml` runs install (frozen lockfile), lint, typecheck, test on every PR.
- [ ] `.github` issue and PR templates from this starter pack are in place.

### S-02 Locale registry and i18n package
As a developer, I want one place for languages and UI strings so that no text is hard-coded.
Depends on: S-01. Decisions: I18N-01, I18N-02, I18N-05.
- [ ] `config/locales.json` copied from the starter pack; a typed loader exposes status per locale.
- [ ] `packages/i18n` with ICU MessageFormat (i18next or FormatJS, choice recorded in the PR) and Dutch plus English message files.
- [ ] A lint rule or test fails on JSX text literals outside `packages/i18n`.
- [ ] CLDR-based time format, week start and default paper size per locale, with a unit test for nl-BE, fr-BE, en-US.

### S-03 Local dev stack
As a developer, I want `pnpm dev` to start everything locally so that I can build against real services.
Depends on: S-01. Decisions: DEV-04, LLM-05, BE-04, BE-05.
- [ ] docker compose with PostgreSQL plus pgvector, an S3-compatible store with two buckets (symbols, private), Ollama, an embedding server and a Whisper-class STT server.
- [ ] `pnpm dev` starts web, api and compose; a health endpoint reports each dependency.
- [ ] README section on first run on macOS (Johan's MacBook Pro).
- [ ] No service in compose calls an outside API.

### S-04 Schema package
As a developer, I want the routine schema as a package so that LLM output, storage and renderer share one contract.
Depends on: S-01. Decisions: DM-02, PIC-03, LLM-04.
- [ ] `packages/schema` holds `routine.schema.json`, `symbol.schema.json`, `routine-patch.schema.json`, examples and invalid fixtures from the starter pack.
- [ ] Generated TypeScript types; a test fails if types and schema drift.
- [ ] `validateRoutine()` (Ajv, draft 2020-12) exported; `pnpm schema:validate` passes all examples and rejects all invalid fixtures in CI.
- [ ] Migration framework stub keyed on `schemaVersion` with one no-op migration test.

## E1 Symbol library

### S-05 Symbol-set adapter interface and fixture set
As a developer, I want a swappable symbol library with a fixture set so that everything downstream works before any licensed set is imported.
Depends on: S-03, S-04. Decisions: PIC-02, PIC-03, PIC-10.
- [ ] `SymbolSetAdapter` and `SymbolLibrary` interfaces per `docs/architecture.md`.
- [ ] Tables `concepts`, `concept_labels`, `symbol_sets`, `symbols`, `symbol_concepts`, `symbol_embeddings` with migrations.
- [ ] MVP concept list `evals/concepts/mvp-concepts.json` with at least 150 concepts and Dutch labels.
- [ ] Fixture adapter imports at least 150 placeholder symbols (CC0 or generated) mapped to those concepts.
- [ ] Import is idempotent (rerun changes nothing) and writes the import report.
- [ ] No code outside `packages/symbols/adapters/` names a specific set.

### S-06 Sclera adapter and import (development only)
As Johan, I want Sclera imported so that Flemish parents get the symbols they know.
Status: **Unblocked for development by Johan, 2 Nov 2026**: the Sclera pictograms are used in the development version under the public licence CC BY-NC 2.0 BE (ADR by the operator). **A public or paid release on Sclera is still blocked:** Sclera vzw is dissolved per the KBO (liquidation closed 5 Jun 2026), so nobody can sign the commercial agreement (PIC-08); the licence gate refuses the set in every release profile. Mapping review and follow-ups: `docs/symbol-sets/sclera-concept-map.md`, open questions section 40.
Depends on: S-05, rights confirmation (development use: Johan's decision of 2 Nov 2026; release: still open, Q1). Decisions: PIC-01, PIC-07, PIC-08.
- [ ] Adapter reads the Sclera Dutch bundle from a local path; no runtime download.
- [ ] Every record carries licence and attribution; `commercialUseCleared` reflects the signed terms.
- [ ] Concept mapping report reviewed; unmapped MVP concepts listed. Deferred: the human review is open question S06-1 (unmapped concepts are listed in `docs/symbol-sets/sclera-concept-map.md`).
- [ ] Retrieval and golden PDF tests pass with Sclera as the active set. Deferred to S06-7 (retrieval eval on a dev database). CI stays on the fixture set per ADR-0085, so CI never runs these on Sclera.

### S-07 Licence gate and credits page
As Johan, I want release builds to refuse uncleared symbol sets so that we never ship symbols we may not sell.
Depends on: S-05. Decisions: PIC-07, PDF-03.
- [ ] Release workflow fails when an enabled set has `commercialUseCleared: false`; a test proves it.
- [ ] Credits page in the web app lists every enabled set with licence and attribution from the database.
- [ ] `SymbolLibrary.attribution(refs)` returns de-duplicated credit lines for a page of symbols.

## E2 Retrieval

### S-08 Keyword retrieval with Unicode-safe normalisation
As a parent, I want "tanden poetsen" to find the toothbrush symbol so that common steps match without fuss.
Depends on: S-05. Decisions: PIC-04, I18N-06.
- [ ] NFC plus case- and accent-insensitive keyword search using locale collation.
- [ ] Tests include Dutch, French, Maltese special letters, Greek and Cyrillic input.
- [ ] Returns ranked candidates with scores for a label and locale.

### S-09 Embeddings and hybrid re-rank
As a parent, I want synonyms and free phrasing to match so that I do not have to guess the right word.
Depends on: S-08. Decisions: PIC-04, PIC-05.
- [ ] Embedding adapter to the self-hosted server; model ID and index version stored.
- [ ] Hybrid score combines keyword and vector results; weights in config.
- [ ] `match()` returns method, confidence and, under the threshold, exactly 3 candidates with `symbol.kind = unresolved`.
- [ ] Retrieval eval (S-31 data, or a 30-case seed set) runs from `pnpm eval --suite retrieval`.

### S-10 Per-child memory and account default
As a parent, I want the app to reuse the symbol I picked for my child so that the same word always gets the same picture.
Depends on: S-09, S-20. Decisions: PIC-04, PIC-06.
- [ ] `remember()` stores child plus concept to symbol; account default stored when a parent marks it.
- [ ] Order: child memory, account default, hybrid retrieval; tests cover each path.
- [ ] Memory is keyed on concept ID and survives a set version change (test with two fixture versions).

## E3 LLM harness

### S-11 LLM provider interface, self-hosted adapter and router
As Johan, I want one model interface with an EU-first router so that we can swap models without touching callers.
Depends on: S-03, S-04. Decisions: LLM-02, LLM-05, PRV-04, MON-03.
- [ ] `LlmProvider` interface and `self-hosted` adapter over an OpenAI-compatible endpoint (Ollama in dev).
- [ ] Router tries self-hosted first, then configured fallbacks; providers with `region: non-eu` are skipped unless the user opted in. A test proves no non-EU call happens without opt-in.
- [ ] Per-user quota check before each call.
- [ ] Logs carry provider, model, latency and token counts only.

### S-12 Two-stage step parsing with schema enforcement and cache
As a parent, I want my sentence turned into clean steps so that I only fix exceptions.
Depends on: S-11, S-09. Decisions: LLM-01, LLM-04, LLM-06, LLM-07, LLM-09.
- [ ] Prompts `parse-steps` and `localise-labels` versioned in `packages/llm/prompts/`.
- [ ] Output validated against the schema; one retry with the error; typed error after the second failure.
- [ ] Temperature 0, fixed seed when supported, cache keyed on input, locale, prompt version, model.
- [ ] Assembled routine stores `provenance.promptId`, `modelProvider`, `modelId`, `leftEu`.
- [ ] Light label check flags unsuitable labels for parent confirmation.
- [ ] The Lukas morning sentence from the brief produces the 7 expected concepts in an integration test against the dev model.

### S-13 Hosted fallback adapters
As Johan, I want OpenRouter, OpenAI, Gemini, Anthropic and Mistral adapters so that we have fallbacks and can compare quality.
Depends on: S-11. Decisions: LLM-02, PRV-04.
- [ ] Five adapters with tool or function calling for structured output, all disabled by default in config.
- [ ] Each adapter declares region and capabilities; contract tests run against recorded fixtures (no live calls in CI).
- [ ] An adapter cannot be enabled in production config without a processor register entry (check in CI).

## E4 Renderer and templates

### S-14 Renderer spike: Typst against headless Chromium
As Johan, I want a one-day spike so that the renderer choice is confirmed before we build on it.
Depends on: S-04. Decisions: PDF-01.
- [ ] Both engines render the vertical-strip layout from `nl-BE-ochtend.routine.json` on A4.
- [ ] Compared: byte determinism across 3 runs, render time, glyph support for the Greek and Bulgarian samples, image size.
- [ ] Findings written as an addendum to the PDF-01 ADR; Typst stays unless the spike shows a blocker.

### S-15 Font coverage check and default font
As a parent in any EU language, I want every letter to print correctly so that cards look right.
Depends on: S-01. Decisions: PDF-04, I18N-03.
- [ ] Script checks Andika, Atkinson Hyperlegible and Noto Sans against all characters of the 22 languages plus Greek and Cyrillic.
- [ ] Results in `packages/renderer/fonts/coverage.md`; default font picked by the rule in the PDF-04 ADR, with Noto fallback.
- [ ] Fonts and licences committed under `packages/renderer/fonts/`.

### S-16 Typst renderer with vertical strip and attribution footer
As a parent, I want a clean printable strip so that I can hang the routine on the wall.
Depends on: S-14, S-15, S-07. Decisions: PDF-01, PDF-02, PDF-03, QA-04.
- [ ] `Renderer.render()` wraps the pinned Typst version; fixed metadata; same input gives the same bytes.
- [ ] `vertical-strip` template with optional times, labels and done box.
- [ ] Attribution footer on every page from the symbols used; never overlaps cards (test).
- [ ] Export refuses routines with unresolved steps.
- [ ] Golden PDFs and PNGs committed; `pnpm test:pdf` runs in CI.

### S-17 Horizontal row, cut-out cards and now/next templates
As a parent, I want the other three layouts so that I can match how my child uses routines.
Depends on: S-16. Decisions: PDF-02.
- [ ] Three templates with golden files on A4, Letter and A5.
- [ ] Cut-out cards supports `cardsPerPage` and per-step `locationCopy`.
- [ ] Now/next renders 2 large cells.
- [ ] Horizontal row reads `layout.direction` (ltr in tests).

### S-18 Paper sizes, cut lines, safe margins, BW mode, readability rules
As a parent printing at home, I want cards that fit my paper and printer so that nothing is cut off.
Depends on: S-17. Decisions: PDF-05, PDF-06, A11Y-03.
- [ ] A4, Letter, A5, portrait and landscape, custom mm sizes; 10 mm safe margin.
- [ ] Cut lines toggle; `colourMode: bw` uses set variants or a tested greyscale filter.
- [ ] Minimum symbol and label sizes from `docs/template-spec.md` enforced; too-long labels shrink then warn.
- [ ] Greek and Bulgarian samples render with correct glyphs (glyph check in CI).

## E5 Accounts, children and privacy

### S-19 Magic link login with optional passkeys
As a parent, I want to log in with my email so that I do not need another password.
Depends on: S-03. Decisions: PRV-01.
- [ ] Email magic link login; links expire and are single-use.
- [ ] Optional passkey registration and login.
- [ ] Auth component choice (self-hosted or library) recorded in an ADR; it runs in the EU.
- [ ] Email delivery behind an adapter with a dev mailbox.

### S-20 Child profiles with consent screen
As a parent, I want a profile per child so that routines and symbol choices stay separate.
Depends on: S-19. Decisions: DM-01, DM-04, PRV-02.
- [ ] ChildProfile holds nickname and optional age band only; no other personal fields.
- [ ] Explicit consent screen before the first routine for a child (wording placeholder until legal review).
- [ ] Nullable `workspace_id` on account-owned tables.
- [ ] Privacy lint in CI fails on diagnosis-like column or field names.

### S-21 Opt-in settings for non-EU providers and model improvement
As a parent, I want to choose whether my data may leave the EU or help improve the app so that I stay in control.
Depends on: S-19, S-11. Decisions: PRV-04, PRV-06.
- [ ] Two separate, revocable opt-ins with the provider list shown.
- [ ] Router reads the opt-in live; revoking takes effect on the next call (test).
- [ ] Consent records stored with timestamp and wording version.

## E6 Editor flow

### S-22 Type a routine and see steps
As a parent, I want to type my routine and see the steps with symbols so that I can check them fast.
Depends on: S-12, S-10, S-20, S-02. Decisions: PLT-01, PLT-03, A11Y-02.
- [ ] Text box for the routine, child picker, locale from account.
- [ ] Steps list with symbol, label and time; unresolved steps show the 3 candidates to pick from.
- [ ] Picking a candidate stores it in child memory.
- [ ] Phone and desktop layouts; axe passes; keyboard-only flow works.

### S-23 Edit steps: swap symbol, rename, reorder, time, done box
As a parent, I want to fix any step by hand so that the routine fits my child.
Depends on: S-22. Decisions: PIC-04, A11Y-02.
- [ ] Swap opens a visual symbol picker with search and category browse (works without typing).
- [ ] Rename, reorder (drag and keyboard), add or remove a step, set time, toggle done box and location copy.
- [ ] Every edit saves a new routine version.

### S-24 Layout and paper picker with live preview
As a parent, I want to see exactly what will print so that I do not waste paper.
Depends on: S-23, S-18. Decisions: PDF-07, I18N-05.
- [ ] Pick template, paper size, orientation, colour mode and options.
- [ ] Preview shows rasterised pages of the real PDF, debounced on edit.
- [ ] Default paper from locale.

### S-25 Export PDF and offline reprint
As a parent, I want to download and reprint my PDF, even offline, so that I can print when I need to.
Depends on: S-24. Decisions: PDF-05, OFF-01, PLT-01.
- [ ] Export stores the PDF in the private bucket and downloads it; "print at 100 percent" hint shown.
- [ ] PWA manifest and service worker; saved PDFs are viewable and printable offline.
- [ ] Time from typed input to PDF under 60 seconds on the dev stack for the Lukas example (measured in e2e).

### S-26 Photo as a symbol
As a parent, I want to use a photo of our own bike so that my child recognises it.
Depends on: S-23. Decisions: PIC-09, BE-05.
- [ ] Upload with crop; stored in the private bucket; served by short-lived signed URL.
- [ ] Photo steps render in all templates without a licence footer line.
- [ ] Photos are never sent to an LLM (test).

## E7 Voice input

### S-27 STT adapter with delete-after-transcription
As a parent, I want to speak my routine so that I can make it while busy.
Depends on: S-03, S-19. Decisions: STT-01, STT-02, STT-03, STT-04.
- [ ] `SttProvider` interface and Whisper-class adapter; account locale as default, auto-detect only as a hint.
- [ ] Audio uploaded as a file, transcribed, then deleted, also on failure; a test asserts the object is gone.
- [ ] LLM post-correction with the account vocabulary (child nickname, local words).
- [ ] Voice button only shown for locales with `voice: true`.

### S-28 Record and correct transcript in the editor
As a parent, I want to see and fix what the app heard so that mistakes do not reach the cards.
Depends on: S-27, S-22.
- [ ] Record button on phone and desktop; recording state is clear and accessible.
- [ ] Transcript shown editable before parsing.
- [ ] e2e test with a recorded Dutch sample.

## E8 Saved routines and edits

### S-29 Routine list, history and named snapshots
As a parent, I want my routines saved per child so that I can reuse them.
Depends on: S-23. Decisions: DM-03.
- [ ] List routines per child; open, duplicate, delete.
- [ ] Version history with restore; named snapshots such as "schooldagen" and "vakantie".

### S-30 Edit by instruction
As a parent, I want to say "same as yesterday, but swimming after school" so that small changes take seconds.
Depends on: S-29, S-12. Decisions: LLM-08.
- [ ] Prompt `edit-patch` returns a patch valid against `routine-patch.schema.json`.
- [ ] UI shows the change as a diff; apply creates a new version.
- [ ] Untouched steps are byte-identical after applying (test).
- [ ] Patch schema moves from 0.x to 1.0.0 in this story.

## E9 Evals

### S-31 Dutch LLM and retrieval eval set with CI gate
As Johan, I want a fixed Dutch test set so that model or prompt changes cannot silently make results worse.
Depends on: S-12, S-09. Decisions: QA-02, OPS-05, DEV-03.
- [ ] 50 to 100 Dutch cases in the format of `docs/evals.md`, reviewed by Johan.
- [ ] Runner computes all metrics in `docs/evals.md` and writes a report.
- [ ] `evals/thresholds.json` holds the values Johan signs off; CI eval job on path filters blocks merges under threshold.
- [ ] Greek and Bulgarian smoke cases run end to end without a quality bar.
- [ ] 20 to 30 Dutch edit-by-instruction cases (base routine, instruction, expected ops) for `edit-patch@1.0.0` (S30-2, ADR-0018 addendum), plus an el-GR and a bg-BG smoke edit case (S30-10). Metrics: valid patch rate, exact op match, untouched-step precision, new-step concept accuracy. Johan signs their thresholds; then the CI eval path filter covers `packages/llm/prompts/edit-patch/`.

### S-32 Dutch STT eval set
As Johan, I want measured Dutch WER so that voice is only switched on when it works.
Depends on: S-27. Decisions: QA-03.
- [ ] At least 30 recorded Dutch utterances from consenting adults, with reference transcripts.
- [ ] `pnpm eval --suite stt --locale nl-BE` reports WER; threshold from `evals/thresholds.json`.

## E10 Data rights and ops

### S-33 Export my data and delete account
As a parent, I want to take my data with me or remove it all so that I stay in control.
Depends on: S-29. Decisions: PRV-05.
- [ ] One ZIP with routines (JSON), PDFs and photos.
- [ ] Account deletion purges database rows, bucket objects and cache entries; confirmation email sent.
- [ ] Integration test checks nothing for the account remains.

### S-34 Inactive account purge with warning email
As Johan, I want inactive accounts purged so that we do not keep children's data we no longer need.
Depends on: S-33. Decisions: PRV-05.
- [ ] Daily job finds accounts with no login for 12 months, sends a warning email, then purges after the warning period (period in config; value pending Johan).
- [ ] Login during the warning period cancels the purge.

### S-35 Staging deploy, monitoring and backups
As Johan, I want a staging environment with backups so that a beta can run safely.
Depends on: S-25, GPU host pick. Decisions: DEV-04, BE-01, OPS-01, OPS-02, ANL-01.
- [ ] OpenTofu module for the chosen EU provider; Docker images built in CI; deploy to staging on merge to main, production by manual promote.
- [ ] Daily encrypted backups plus WAL archiving to a second EU location; documented restore tested once (RPO 1 hour, RTO 4 hours).
- [ ] Error tracking and metrics with PII scrubbing; self-hosted privacy-first analytics with the ANL-02 metrics.
- [ ] No cloud resources are created by Claude Code; Johan applies the plan.

## E11 Web redesign

Design: `docs/superpowers/specs/2026-11-28-web-redesign-design.md`. Styling stack: ADR-0087. Core flow first, so these stories go ahead of the open UI follow-ups (#68, #70). One issue, one branch, one PR each, in this order.

### W-01 Foundation
Issue #105. Depends on: none. Decisions: ADR-0087, PLT-02, PLT-03.
- [ ] Tailwind v4, shadcn/ui setup, design tokens and Inter (bundled); logical-utilities guard test; React Router with today's routes; top bar with the menu. Old screens still render.

### W-02 Type screen
Depends on: W-01. Status: **done** (story 2, #107).
- [x] `/` is the type screen, with "For whom?" and inline add child (consent shown inline), and the making-cards state.

### W-03 Cards
Depends on: W-02. Status: **done** (story 3, #109).
- [x] Step list with closed, open and unsure cards, add step, change by sentence, reorder.

### W-04 Print pane
Depends on: W-03.
- [ ] Layout pills, live preview, download and options; side by side on a laptop.

### W-05 The rest
Depends on: W-04.
- [ ] Every other screen converted to the new components; old CSS removed; Tailwind preflight switched on.
