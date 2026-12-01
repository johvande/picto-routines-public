# ADR-0058: WCAG 2.2 AA for the parent app

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: A11Y-01
- Related register items: PLT-02
- MVP-blocking: No

## Context

Question: Target standard for the parent app.

Options considered: (a) WCAG 2.2 AA; (b) WCAG 2.1 AA; (c) Best effort.

Trade-offs: (a) current standard, aligns with European Accessibility Act direction (applicability to this app UNVERIFIED); (b) older baseline; (c) risk for parents with disabilities.

## Decision

Recommendation accepted as written: (a), checked with automated tools plus manual keyboard and screen-reader tests.

## Consequences

- Automated accessibility checks run in CI.
- Manual keyboard and screen-reader tests are part of the definition of done for UI stories.
