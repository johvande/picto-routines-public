# ADR-0054: Outside processors with DPAs, child data leaves the EU only with opt-in

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:25 CET
- Register ID: PRV-04
- Related register items: LLM-02
- MVP-blocking: Yes

## Context

Question: Third-party processors (Claude API fallback, email, payments).

Options considered: (a) Allow with DPAs and SCCs listed; (b) EU-only processors; (c) Fallback opt-in per user.

Trade-offs: (a) flexible, more disclosure; (b) cleanest, may exclude Claude fallback unless EU processing exists (UNVERIFIED); (c) respects users, adds UI.

## Decision

(a)+(c) outside processors allowed with DPAs/SCCs listed; child data leaves the EU only with per-user opt-in.

## Consequences

- A processor register lists every processor, DPA and SCC.
- The LLM router blocks non-EU providers for a user unless that user opted in; this is tested.
- Each routine records whether a non-EU processor handled it (provenance.leftEu).
