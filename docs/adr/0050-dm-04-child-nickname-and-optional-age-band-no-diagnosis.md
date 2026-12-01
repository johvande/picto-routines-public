# ADR-0050: Child nickname and optional age band, no diagnosis

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: DM-04
- Related register items: PRV-02
- MVP-blocking: Yes

## Context

Question: Child identity data.

Options considered: (a) Nickname only; (b) Name plus age; (c) Name, age, diagnosis notes.

Trade-offs: (a) least sensitive; (b) helps age-appropriate defaults; (c) special-category health data under GDPR Art. 9.

## Decision

Recommendation accepted as written: (a) with optional age band. Do not collect diagnosis.

## Consequences

- ChildProfile holds a nickname and an optional age band only.
- No diagnosis field exists anywhere; the schemas reject unknown properties.
- Free-text note fields show a hint not to enter health details.
