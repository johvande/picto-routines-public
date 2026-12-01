# ADR-0001: PWA on a responsive web app

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: PLT-01
- Related register items: OFF-01, STT-03, MON-02
- MVP-blocking: Yes

## Context

Question: Which client form ships first?

Options considered: (a) Responsive web app; (b) PWA (web plus install and offline cache); (c) Native mobile (iOS/Android); (d) Cross-platform mobile (React Native / Flutter).

Trade-offs: (a) fastest to build, printing from desktop is natural; (b) adds install and offline at small cost, iOS PWA limits apply (UNVERIFIED for current iOS version); (c) best mic and app-store reach, two codebases, store fees; (d) one codebase, printing and PDF preview are weaker on phones.

## Decision

Recommendation accepted as written: (b) PWA built on a responsive web app. Native later only if usage data asks for it.

## Consequences

- One codebase serves phone capture and desktop print.
- Service worker and manifest are in scope from the first sprint; offline depth is set by OFF-01 (open).
- iOS PWA limits must be checked on the current iOS version before relying on install or mic features.
- Native apps are only reconsidered when usage data asks for them.
