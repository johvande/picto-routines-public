# ADR-0061: Offline viewing and re-printing of saved PDFs

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: OFF-01
- Related register items: PLT-01
- MVP-blocking: No

## Context

Question: Offline scope.

Options considered: (a) Online only; (b) Offline viewing and re-printing of saved PDFs; (c) Full offline editing with sync.

Trade-offs: (a) simplest; (b) cheap via PWA cache; (c) needs local models or queued processing, sync conflicts.

## Decision

Recommendation accepted as written: (b).

## Consequences

- The PWA caches saved PDFs for offline viewing and printing.
- Editing needs a connection in the MVP.
