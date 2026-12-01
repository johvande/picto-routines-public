# ADR-0004: Live tablet view out of MVP, data model ready for it

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: PLT-04
- Related register items: DM-01
- MVP-blocking: No

## Context

Question: Live on-screen schedule view (tablet mode).

Options considered: (a) Out of MVP; (b) Read-only view in MVP; (c) Interactive tick-off view.

Trade-offs: (a) keeps focus on print; (b) cheap reuse of preview; (c) new product surface, child-facing UX and safety work.

## Decision

Recommendation accepted as written: (a). Design the data model so (c) is possible later.

## Consequences

- No child-facing screen in the MVP.
- Step IDs and done state can be added to the routine model later for an interactive tick-off view.
