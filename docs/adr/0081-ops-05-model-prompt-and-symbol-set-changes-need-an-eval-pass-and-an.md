# ADR-0081: Model, prompt and symbol-set changes need an eval pass and an ADR

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: OPS-05
- Related register items: QA-02, DEV-03
- MVP-blocking: No

## Context

Question: Model and prompt change management.

Options considered: (a) Every model, prompt or symbol-set change needs a passing eval run and an ADR entry; (b) Ad-hoc.

Trade-offs: (a) protects consistency; (b) drift.

## Decision

Recommendation accepted as written: (a).

## Consequences

- Every model, prompt or symbol-set change needs a passing eval run and an ADR entry.
- CI enforces the eval run; reviewers enforce the ADR.
