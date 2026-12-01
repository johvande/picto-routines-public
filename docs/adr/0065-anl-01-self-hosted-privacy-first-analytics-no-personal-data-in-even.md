# ADR-0065: Self-hosted privacy-first analytics, no personal data in events

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: ANL-01
- Related register items: PRV-02
- MVP-blocking: No

## Context

Question: Product analytics tool.

Options considered: (a) Self-hosted privacy-first (Plausible, Umami, PostHog self-hosted); (b) Hosted US analytics; (c) Server logs only.

Trade-offs: (a) EU-friendly, may avoid cookie banner (UNVERIFIED per tool config); (b) rich, consent and transfer issues; (c) minimal insight.

## Decision

Recommendation accepted as written: (a), no personal data in events.

## Consequences

- Analytics run self-hosted (Plausible, Umami or PostHog self-hosted).
- Events carry no personal data and no routine content.
