# ADR-0049: Edit history plus named snapshots

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: DM-03
- Related register items: DM-02
- MVP-blocking: No

## Context

Question: Versioning of routines.

Options considered: (a) Keep history of each edit; (b) Latest only; (c) Named snapshots ("school days", "holidays").

Trade-offs: (a) undo and audit; (b) simplest; (c) matches parent use.

## Decision

Recommendation accepted as written: (a) plus (c).

## Consequences

- Every routine edit is kept as a version for undo and audit.
- Parents can save named snapshots such as school days and holidays.
