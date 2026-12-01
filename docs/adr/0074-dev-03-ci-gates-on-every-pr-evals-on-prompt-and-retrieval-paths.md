# ADR-0074: CI gates on every PR, evals on prompt and retrieval paths

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: DEV-03
- Related register items: QA-02, QA-04
- MVP-blocking: Yes

## Context

Question: CI pipeline.

Options considered: (a) Lint, typecheck, unit, e2e, PDF golden tests on every PR; evals on PRs touching prompts or retrieval; (b) Tests only.

Trade-offs: (a) guards consistency promise; (b) cheaper, misses drift.

## Decision

Recommendation accepted as written: (a), with eval run gated by path filters and a GPU or API runner.

## Consequences

- Lint, typecheck, unit, integration, e2e and golden PDF tests run on every PR.
- Evals run on PRs touching prompts, retrieval, symbol imports or model config, on a GPU or API runner.
