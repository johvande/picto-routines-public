# ADR-0064: Per-user quotas for LLM and STT

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: MON-03
- Related register items: LLM-02
- MVP-blocking: No

## Context

Question: Cost guardrails for LLM and STT usage.

Options considered: (a) Per-user quotas; (b) Rate limits only; (c) None.

Trade-offs: (a) protects margin; (b) prevents abuse only; (c) cost risk with fallback API.

## Decision

Recommendation accepted as written: (a).

## Consequences

- Each user has quotas for LLM and STT calls; fallback providers count against them.
- Quota hits return a clear message to the parent.
