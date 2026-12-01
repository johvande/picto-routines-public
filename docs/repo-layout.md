# Repo layout and CI plan

Repo: private GitHub repo `johvande/picto-routines` (DEV-02). This document is a plan; the repo is created by Johan, and the scaffold lands through story S-01. Package manager: pnpm. Claude Code runs on Johan's MacBook Pro.

## 1. Monorepo layout (DEV-01)

```
picto-routines/
  CLAUDE.md
  README.md
  package.json               # root scripts: dev, build, lint, typecheck, test, test:e2e, test:pdf, eval, render, schema:validate, symbols:import
  pnpm-workspace.yaml
  turbo.json
  tsconfig.base.json         # strict, noUncheckedIndexedAccess
  .github/
    workflows/ci.yml         # every PR
    workflows/evals.yml      # path-filtered eval runs
    workflows/release.yml    # images, licence gate, staging deploy
    ISSUE_TEMPLATE/story.md
    pull_request_template.md
    CODEOWNERS               # johvande on everything
  config/
    locales.json
    providers.example.json   # LLM adapters, regions, enabled flags (no secrets)
  apps/
    web/                     # Vite + React + TS PWA
      src/features/{capture,editor,preview,routines,settings,credits}/
      src/service-worker.ts
    api/                     # Fastify modular monolith
      src/modules/{routines,llm,stt,symbols,retrieval,renderer,accounts,privacy,jobs,entitlements}/
      src/http/              # routes, input validation at the boundary
      src/db/                # migration runner; SQL files live in the owning module package
  packages/
    schema/                  # routine, symbol, patch schemas; generated types; validators; migrations
    llm/                     # LlmProvider, adapters/, router, harness, prompts/<id>/<semver>/
    stt/                     # SttProvider, adapters/
    symbols/                 # SymbolSetAdapter, adapters/{fixture,sclera}/, import CLI, migrations/
    retrieval/               # keyword, embeddings, re-rank, memory
    renderer/                # Typst wrapper, templates/, fonts/, golden/
    i18n/                    # messages/<lang>.json, loaders, CLDR helpers
    config/                  # eslint, prettier, tsconfig presets
  evals/
    concepts/mvp-concepts.json
    llm/<locale>/cases.jsonl
    retrieval/<locale>/cases.jsonl
    stt/<locale>/
    smoke/
    thresholds.json
    runner/
  infra/
    docker/                  # Dockerfiles per image
    compose/dev.yml          # postgres+pgvector, s3, ollama, embeddings, stt
    tofu/                    # OpenTofu; provider module chosen after GPU check
  docs/
    adr/  architecture.md  backlog.md  open-questions.md  ...
```

Module rule: anything in `apps/api/src/modules/<m>/` is reached only through `index.ts`. ESLint `no-restricted-imports` enforces it.

## 2. CI checks

### ci.yml (every PR)
1. `pnpm install --frozen-lockfile`
2. `pnpm lint` (ESLint plus Prettier check, module boundary rule, no JSX text literals)
3. `pnpm typecheck`
4. `pnpm schema:validate`
5. `pnpm test` with a Postgres plus pgvector service container
6. `pnpm test:pdf` (pinned Typst, golden visual diff, byte identity)
7. `pnpm test:e2e` (Playwright, Chromium and WebKit, axe checks)
8. Script smoke tests (Greek, Bulgarian)
9. Privacy lint (no content fields in log calls, no diagnosis-like fields)
10. ADR check (prompts, model config or symbol imports changed without a `docs/adr/` change fails)

### evals.yml (path filter)
Triggers on `packages/llm/**`, `packages/retrieval/**`, `packages/symbols/**`, `packages/stt/**`, `evals/**`, `config/providers*.json`. Runs on a self-hosted GPU runner or an EU API endpoint (after the GPU host pick). Fails under `evals/thresholds.json`. Posts the report as a PR comment with metrics only.

### release.yml (merge to main)
Builds Docker images, runs the licence gate, deploys to staging. Production is a manual promote. No workflow creates cloud resources; OpenTofu plans are applied by Johan.

## 3. Branch and PR rules

- One backlog story per branch `story/<issue>-<slug>` and per PR.
- PR body: link to the issue plus the acceptance criteria as a checklist with evidence.
- No direct pushes to `main`; branch protection requires the ci.yml checks, evals where triggered, and Johan's approval. Johan merges.
- Squash merge; linear history.
