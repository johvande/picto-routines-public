# Definition of done and CI gates

Decisions: DEV-03, DEV-05, QA-01 to QA-04, A11Y-01, OPS-05.

## 1. A story is done when

1. Every acceptance criterion in the issue is met and ticked in the PR checklist with evidence.
2. Code is on a branch `story/<issue>-<slug>`, in one PR that links the issue. Johan reviewed and merged it. Nobody pushed to `main` directly.
3. All CI gates below are green.
4. New behaviour has tests at the right layer (unit, integration, e2e, golden PDF).
5. Docs are updated in the same PR: CLAUDE.md, the relevant spec, and an ADR when a decision changed.
6. No privacy rule in CLAUDE.md section 9 is broken; logs added in the PR contain IDs only.
7. User-facing text goes through `packages/i18n`, with at least the Dutch string present.
8. UI changes pass axe checks and a manual keyboard pass (WCAG 2.2 AA target).

## 2. CI gates (GitHub Actions, every PR)

| Gate | Command | Blocks merge |
|---|---|---|
| Install with lockfile | `pnpm install --frozen-lockfile` | Yes |
| Lint and format | `pnpm lint` | Yes |
| Typecheck | `pnpm typecheck` | Yes |
| Unit and integration | `pnpm test` (Vitest, Postgres service container) | Yes |
| Schema validation | `pnpm schema:validate` (examples valid, invalid fixtures rejected) | Yes |
| E2E | `pnpm test:e2e` (Playwright, Chromium and WebKit) | Yes |
| Golden PDFs | `pnpm test:pdf` (visual diff; byte identity within pinned Typst) | Yes |
| Accessibility | axe in Playwright on core screens | Yes |
| Script smoke tests | Greek and Bulgarian through validate, render, glyph check | Yes |
| Privacy lint | grep rules: no logging of known content fields, no diagnosis-like fields in schemas or migrations | Yes |
| Evals | `pnpm eval` on path filter (`packages/llm/**`, `packages/retrieval/**`, `packages/symbols/**`, `packages/stt/**`, `evals/**`, model config) | Yes, against `evals/thresholds.json` |
| ADR check | PR touching prompts, model config or symbol imports must add or change a file in `docs/adr/` | Yes |
| Licence gate (release workflow only) | fails if an enabled set has `commercialUseCleared: false` | Yes for production |
| Dependency audit | `pnpm audit --prod` | Warn |

## 3. Branch protection on `main`

Required checks above, at least one approving review (Johan), linear history, no force pushes, no direct pushes.
