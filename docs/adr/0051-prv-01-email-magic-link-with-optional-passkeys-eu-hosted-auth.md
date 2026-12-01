# ADR-0051: Email magic link with optional passkeys, EU-hosted auth

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: PRV-01
- Related register items: BE-01
- MVP-blocking: Yes

## Context

Question: Authentication.

Options considered: (a) Email magic link; (b) Email plus password; (c) Social login (Apple, Google); (d) Passkeys.

Trade-offs: (a) simple for parents; (b) familiar, password risk; (c) convenient, data sharing with big tech; (d) secure, support burden.

## Decision

Recommendation accepted as written: (a) plus (d) optional; auth via a self-hosted, EU-hosted option (e.g. Keycloak or a library) or an EU-hosted provider.

## Consequences

- Login is by email magic link; passkeys are optional.
- Auth runs self-hosted or at an EU-hosted provider; the exact component is picked in the first auth story.
- No social login in the MVP.
