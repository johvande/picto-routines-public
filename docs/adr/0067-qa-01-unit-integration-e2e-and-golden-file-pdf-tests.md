# ADR-0067: Unit, integration, e2e and golden-file PDF tests

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: QA-01
- Related register items: PDF-01
- MVP-blocking: Yes

## Context

Question: Test layers.

Options considered: (a) Unit, integration, end-to-end (Playwright), plus golden-file PDF tests; (b) Unit and e2e only.

Trade-offs: (a) catches render regressions; (b) cheaper, misses print drift.

## Decision

Recommendation accepted as written: (a).

## Consequences

- Vitest for unit and integration, Playwright for e2e, golden PDFs for the renderer.
- All four layers run in CI.
