# ADR-0047: Core entities with nullable workspace ID

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: DM-01
- Related register items: PRV-01
- MVP-blocking: Yes

## Context

Question: Core entities.

Options considered: (a) Account, Child profile, Routine, Step, Layout, Export; (b) Plus Household/Team for therapists and schools; (c) Minimal: Account and Routine.

Trade-offs: (a) fits MVP; (b) needed for sharing later; (c) blocks per-child memory.

## Decision

Recommendation accepted as written: (a) with a nullable workspace ID so (b) can be added without migration pain.

## Consequences

- Entities: Account, ChildProfile, Routine, Step (inside the routine document), Layout, Export.
- workspace_id is nullable on account-owned rows so teams can be added later.
