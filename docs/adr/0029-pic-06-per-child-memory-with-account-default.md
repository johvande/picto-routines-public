# ADR-0029: Per-child memory with account default

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: PIC-06
- Related register items: DM-01
- MVP-blocking: No

## Context

Question: Per-child picto memory scope.

Options considered: (a) Per child; (b) Per account; (c) Per child with account default.

Trade-offs: (a) matches therapist advice of fixed pictos per child; (b) simpler; (c) both.

## Decision

Recommendation accepted as written: (c).

## Consequences

- Symbol choices are remembered per child per concept, with an account-level default as fallback.
- Memory is keyed on concept ID, so it survives set swaps and language changes.
