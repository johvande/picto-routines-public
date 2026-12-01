# ADR-0063: Compare Mollie and Stripe on official fee pages, then pick

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:29 CET
- Register ID: MON-02
- Related register items: MON-01
- MVP-blocking: No

## Context

Question: Payment provider.

Options considered: (a) Stripe; (b) Mollie (EU, strong Bancontact support); (c) Merchant of record (Paddle, Lemon Squeezy).

Trade-offs: (a) best developer tooling; (b) local Belgian payment methods; (c) handles EU VAT for you, higher fee (no figures sourced).

## Decision

Compare Mollie and Stripe on official fee pages (incl. Bancontact, EU VAT handling), then pick.

## Consequences

- Payments sit behind a payment adapter.
- The comparison covers Bancontact and EU VAT handling; the pick gets its own ADR.
