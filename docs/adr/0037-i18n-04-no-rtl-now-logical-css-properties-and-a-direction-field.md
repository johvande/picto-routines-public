# ADR-0037: No RTL now, logical CSS properties and a direction field

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: I18N-04
- Related register items: PDF-02
- MVP-blocking: No

## Context

Question: RTL support.

Options considered: (a) Not needed, but use CSS logical properties and a layout direction field in templates; (b) Ignore.

Trade-offs: (a) near-zero cost keeps door open; (b) costly retrofit if ever needed.

## Decision

Recommendation accepted as written: (a).

## Consequences

- CSS uses logical properties; templates read layout.direction.
- Only ltr ships.
