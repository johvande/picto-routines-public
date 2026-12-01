# ADR-0019: Closed vocabulary plus a light label check

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: LLM-09
- Related register items: LLM-01
- MVP-blocking: No

## Context

Question: Safety and content filtering.

Options considered: (a) Input/output moderation step; (b) Closed vocabulary only (pictos and labels); (c) None beyond schema.

Trade-offs: (a) catches harmful text, adds latency; (b) inherent limit since output is labels and picto IDs; (c) risk of inappropriate labels printed for a child.

## Decision

Recommendation accepted as written: (b) plus a light label check (a) on free-text labels.

## Consequences

- Printed output is limited to labels and licensed symbols.
- Free-text labels pass a light check before they can be printed; flagged labels ask the parent to confirm.
