# ADR-0052: Contract for core service, explicit consent where health inference is likely

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:25 CET
- Register ID: PRV-02
- Related register items: PRV-03
- MVP-blocking: Yes

## Context

Question: Legal basis and data categories.

Options considered: (a) Contract performance for core service, consent for optional features; (b) Consent for everything.

Trade-offs: (a) standard; (b) fragile. Routines may reveal a child's disability, which may count as health data (UNVERIFIED legal view).

## Decision

(a) contract performance for the core service; explicit consent where health inference is likely; legal review.

## Consequences

- The core service runs on contract performance.
- Explicit consent is collected where routines are likely to reveal health information.
- A legal review confirms the approach before beta.
