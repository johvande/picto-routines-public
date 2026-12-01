# CLAUDE.md: pictogram routine app (working title)

Project instructions for Claude Code. Read this file first in every session. Decisions behind every rule here are in `docs/adr/` (one ADR per register item, IDs such as PIC-04). If this file and an ADR disagree, the ADR wins and this file gets fixed in the same PR.

## 1. Product in one paragraph

Parents of autistic children say or type a routine ("Ochtend voor Lukas: opstaan, plassen, aankleden, ontbijt, tanden poetsen, jas aan, fiets naar school") and get a print-ready set of pictogram cards in under a minute. The app splits the input into steps, matches each step to a licensed symbol, lets the parent swap symbols, rename, reorder and add times or done boxes, then renders a deterministic PDF in one of four layouts on A4, Letter, A5 or a custom size. Routines are saved per child and can be edited by instruction ("same as yesterday, but swimming after school"). First market: parents in Flanders. Later: therapists, special-needs schools and care settings. It is a planning and printing tool. It makes no therapy or medical claims.

## 2. Constraints (apply to every change)

- **C1.** Parents create and tweak visual routines for (autistic) children from natural voice or text.
- **C2.** LLM plus harness gives very consistent output. The LLM produces structured steps only and never draws or picks symbols.
- **C3.** Deterministic, print-ready PDF export: A4, Letter, A5, custom sizes.
- **C4.** Belgian conventions first. **Sclera is the launch set** (PIC-01). Its licence is CC BY-NC 2.0 BE, so any public or paid release waits for the signed commercial agreement with Sclera vzw (PIC-08). Internal prototyping runs under the non-commercial licence. **Risk:** per the KBO, Sclera vzw is dissolved (liquidation closed 5 Jun 2026) and the current rights holder is unverified. The Sclera import story stays blocked until rights are confirmed. Build against the symbol-set adapter interface with a fixture set, so Sclera can be replaced by another set without changes outside its adapter.
- **C5.** All 22 Latin-script EU official languages in the pipeline from day one, each switched on only when its evals pass. Greek and Bulgarian Cyrillic are prepared in code and tests, shipped later. RTL is out of scope, and nothing may hard-block it.
- **C6.** Flexibility: avoid lock-in on model, symbol set, hosting and renderer. Every external dependency sits behind an interface.
- **C7.** Models: self-hosted open model on EU GPU first. Fallbacks through OpenRouter and direct providers (OpenAI, Gemini, Anthropic, Mistral) per LLM-02. Gemini is a supported product option for end users.
- **C8.** Children's data: GDPR, EU hosting, voice deleted right after transcription, no medical or therapy claims.

## 3. Architecture

Modular monolith (BE-03). Full detail in `docs/architecture.md`.

- **Client:** PWA on a responsive web app (PLT-01), React with TypeScript strict (PLT-02). Vite plus React and React Router; Tailwind CSS and shadcn/ui (ADR-0087). No TanStack Query. Phone-first capture, desktop-first layout and print (PLT-03).
- **API:** TypeScript on Node (BE-02). Starter default: Fastify. Modules: `routines`, `llm`, `stt`, `symbols`, `retrieval`, `renderer`, `accounts`, `privacy`, `jobs`, `entitlements`. Modules call each other only through their exported interface in `index.ts`. No module reads another module's tables.
- **Data:** PostgreSQL with JSONB for routine documents and pgvector for symbol retrieval (BE-04). Object storage at the same EU provider: a public or EU-CDN bucket for licensed symbols, a private bucket for photos and PDFs (BE-05). Jobs through a PostgreSQL-backed queue (BE-06).
- **LLM layer:** one provider-agnostic interface `LlmProvider` with adapters `self-hosted`, `openrouter`, `openai`, `gemini`, `anthropic`, `mistral` (LLM-02). Two-stage harness: normalise to canonical intents, then localise labels (LLM-06). Constrained decoding locally, tool calling for hosted providers, both validated against the shared schema, one retry (LLM-04). Ollama or llama.cpp in dev, vLLM in production if load needs it (LLM-05). Temperature 0, fixed seed, cache keyed on input plus prompt ID plus model ID (LLM-07). Edits by instruction return a patch (LLM-08).
- **Speech:** self-hosted Whisper-class STT behind an `SttProvider` interface (STT-01). Upload file, transcribe, delete audio, show transcript for correction (STT-03).
- **Symbols:** one adapter per symbol set, assets imported, stored locally and versioned (PIC-02). Concept layer: stable concept IDs (for example `hygiene.brush-teeth`) are the key everywhere; set symbol IDs are swappable (PIC-03). Tags: category, part of day, colour/BW.
- **Retrieval:** per-child memory first, then account default, then hybrid keyword plus embedding search with re-rank. Below the confidence threshold the step stays `unresolved` and the UI shows exactly 3 candidates (PIC-04, PIC-06). Self-hosted multilingual embedding model (PIC-05).
- **Renderer:** Typst, pinned version, JSON parameters into code templates (PDF-01, PDF-02). Templates: `vertical-strip`, `horizontal-row`, `cut-out-cards`, `now-next`. Attribution footer on every page (PDF-03), embedded subset fonts (PDF-04), cut lines and safe margins (PDF-05). Preview shows rasterised pages of the real PDF (PDF-07).
- **Schema:** `packages/schema` holds `routine.schema.json` (JSON Schema 2020-12), `symbol.schema.json`, the draft `routine-patch.schema.json`, generated TS types and migrations (DM-02). One schema for LLM output, storage and renderer input.

## 4. Repo map

See `docs/repo-layout.md`. Short version:

```
apps/web            PWA (React, TS)
apps/api            Modular monolith (Fastify, TS)
packages/schema     JSON Schemas, generated types, migrations
packages/llm        LlmProvider interface, adapters, prompts, harness
packages/symbols    Symbol-set adapters and import scripts
packages/retrieval  Hybrid search, re-rank, child memory
packages/renderer   Typst templates and render wrapper
packages/i18n       ICU message files, locale registry
evals/              LLM, retrieval and STT eval sets and runners
infra/              OpenTofu, Docker, compose files
docs/               ADRs, specs, backlog
```

## 5. Commands

These are the target commands. Wire them in the foundation stories (backlog E0).

```
pnpm install
pnpm dev                 # web + api + postgres + ollama via docker compose
pnpm build
pnpm lint
pnpm typecheck
pnpm test                # unit + integration (Vitest)
pnpm test:e2e            # Playwright
pnpm test:pdf            # golden PDF and visual diff tests
pnpm schema:validate     # schemas + examples
pnpm eval --suite llm --locale nl-BE
pnpm eval --suite stt --locale nl-BE
pnpm render examples/nl-BE-ochtend.routine.json --out out.pdf
pnpm symbols:import --set sclera --version <v>
```

## 6. Coding standards

- TypeScript `strict: true`, `noUncheckedIndexedAccess: true`. No `any` without a comment that says why.
- Validate at boundaries only: HTTP input, model output, symbol imports, DB reads of JSONB. Inside modules, trust the types.
- Types for routine documents come from `packages/schema`. Never hand-write a parallel type.
- No Latin-only assumptions: Unicode NFC on input, locale collation, no `[a-zA-Z]` regexes on user text, no ASCII slugs from labels.
- CSS logical properties only (`margin-inline-start`), so RTL stays possible.
- All user-facing strings go through ICU MessageFormat in `packages/i18n`. No hard-coded UI text.
- Every external service sits behind an interface with a fake for tests.
- Small PRs. One issue per PR.

## 7. Test and eval gates

A PR merges only when all of these pass (DEV-03, QA-01 to QA-04). Full list in `docs/definition-of-done.md`.

1. Lint, typecheck, unit and integration tests.
2. Playwright e2e for the core flow.
3. Golden PDF tests: visual diff in CI, byte-identical within one pinned Typst version.
4. Schema validation of all examples, including the Greek and Bulgarian smoke tests.
5. Accessibility checks (axe) on changed UI, WCAG 2.2 AA target.
6. Evals (`evals/`) when the PR touches `packages/llm`, `packages/retrieval`, `packages/symbols`, prompts or model config. A drop under threshold blocks merge. Thresholds are in `docs/evals.md`.
7. Model, prompt or symbol-set changes also add or supersede an ADR (OPS-05).

## 8. Working agreements

- **Where you run:** Cursor Cloud Agents are the builder. Claude Code on Johan's MacBook Pro is backup only. Repo: private GitHub repo `johvande/picto-routines` (DEV-02). Package manager: pnpm.
- **One story, one branch, one PR.** Branch name `story/<issue-number>-<short-slug>`. The PR body carries the story's acceptance criteria as a checklist, each item ticked with evidence (test name, screenshot or command output).
- **No direct pushes to `main`.** Johan reviews and merges every PR. Do not merge your own PRs, do not force-push shared branches, do not change branch protection.
- Every PR links a GitHub issue with acceptance criteria. Use `.github/ISSUE_TEMPLATE/story.md` and `.github/pull_request_template.md`.
- Work the backlog in order (`docs/backlog.md`). Do not start a story whose dependencies are open.
- A change to a decision needs a new ADR. Ask Johan before writing one; Johan is the decision owner, Grok is the product owner assistant (OPS-04).
- If a story needs a choice that no ADR covers, stop and add it to `docs/open-questions.md` with a recommendation.
- Do not create cloud resources, buy anything, or contact third parties (Sclera vzw, providers). Prepare and hand over.

## 9. Privacy rules (never break these)

- **Voice:** audio files are deleted right after the transcript is saved. Never log, cache, back up or send audio anywhere else.
- **EU boundary:** no child data leaves the EU unless that user opted in for a non-EU provider (PRV-04). The LLM router enforces this, and a test proves it. Record `provenance.leftEu` on every routine.
- **No diagnosis:** never add a diagnosis, condition or health field to any schema, table, form or event (DM-04). Child profile is nickname plus optional age band.
- **Logs and analytics:** no routine content, labels, transcripts, child nicknames or photos in logs, traces, error reports or analytics events (ANL-01, OPS-01). Log IDs only.
- **No external calls with user data** unless the provider is in the processor register with a DPA (`docs/privacy-requirements.md`).
- **Retention:** routines and photos stay until the parent deletes them; account deletion purges everything; inactive accounts are purged after 12 months with a warning email first (PRV-05). Export-my-data must keep working.
- **Model improvement:** user data enters evals or training only with opt-in, anonymised (PRV-06).
- **Copy:** no therapy, treatment or medical claims in UI text, marketing or docs (PRV-07).

## 10. Licence rules for symbols

- Every symbol record carries licence and attribution (PIC-07). Every PDF page gets the attribution footer.
- `commercialUseCleared` is false for Sclera until the signed agreement exists. Production release builds must refuse sets where it is false.
- Never recolour or modify symbol assets until the legal check on the Sclera terms says it is allowed.
- Never fetch symbols from an outside API at runtime.

## 11. Where to look

| Need | File |
|---|---|
| Why a choice was made | `docs/adr/` |
| Module boundaries and data flows | `docs/architecture.md` |
| Routine format | `packages/schema/routine.schema.json` (here: `schema/`) |
| Symbol import contract | `docs/symbol-set-spec.md` |
| Prompts, retries, caching | `docs/llm-harness-spec.md` |
| Layouts and print rules | `docs/template-spec.md` |
| Evals and thresholds | `docs/evals.md` |
| What to build next | `docs/backlog.md` |
| Data inventory and retention | `docs/privacy-requirements.md` |
| Languages and fonts | `docs/i18n-guide.md` |
| Done means | `docs/definition-of-done.md` |
| Still undecided | `docs/open-questions.md` |
