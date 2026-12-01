# ADR-0062: Pricing decided after the fake-door test, generic entitlements

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:29 CET
- Register ID: MON-01
- Related register items: brief step 5, PIC-08
- MVP-blocking: No (Yes for paid launch)

## Context

Question: Pricing model.

Options considered: (a) Freemium (free routines limit, then subscription); (b) One-time purchase; (c) B2B licences for therapists and schools; (d) Free for parents, paid for professionals.

Trade-offs: (a) recurring revenue, strong free rivals; (b) simple, no recurring income for LLM costs; (c) fewer, larger buyers, longer sales; (d) wide reach, needs B2B demand.

## Decision

Decide after the fake-door test; build entitlement checks generically so any pricing model fits.

## Consequences

- Entitlement checks are generic (feature flags and quotas), so any pricing model fits.
- No pricing is hard-coded.
