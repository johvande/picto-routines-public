# ADR-0077: Self-hosted or EU SaaS monitoring with PII scrubbing

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: OPS-01
- Related register items: PRV-02
- MVP-blocking: No

## Context

Question: Monitoring and error tracking.

Options considered: (a) Self-hosted Sentry/GlitchTip plus Prometheus/Grafana; (b) Hosted SaaS in EU region; (c) Logs only.

Trade-offs: (a) EU data control, ops work; (b) easy, check region and DPA; (c) blind spots.

## Decision

Recommendation accepted as written: (a) or (b) with PII scrubbing; no routine content in logs.

## Consequences

- Error tracking and metrics run self-hosted (GlitchTip or Sentry, Prometheus, Grafana) or at an EU-region SaaS with a DPA.
- PII scrubbing is on; no routine content in logs or error reports.
