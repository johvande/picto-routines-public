# ADR-0024: Sclera as launch symbol set

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:21 CET
- Register ID: PIC-01
- Related register items: PIC-07, PRV-05
- MVP-blocking: Yes

## Context

Question: Launch picto set.

Options considered: (a) Mulberry only; (b) Mulberry plus own photos; (c) Sclera (needs signed agreement); (d) Mulberry plus OpenMoji fill-in.

Trade-offs: (a) commercially safe, smaller set (about 3,100 to 3,400 per brief); (b) adds personal relevance, needs photo privacy; (c) what Flemish parents know, blocked on licence; (d) more coverage, mixed visual style.

## Decision

(c) Sclera is the launch set. Consequence: PIC-08 (signed commercial agreement with Sclera vzw) is now on the critical path for any public or paid release; internal prototyping can proceed under the non-commercial licence.

## Consequences

- The Sclera adapter is the first adapter built.
- The signed Sclera commercial agreement (PIC-08) is on the critical path for any public or paid release; internal prototyping proceeds under the non-commercial licence.
- Release builds refuse to ship a set whose commercialUseCleared flag is false.
- Parent photos are supported as symbols alongside Sclera.
- Risk found on 30 Oct 2026: per the KBO, Sclera vzw is dissolved (liquidation closed 5 Jun 2026). Who holds the rights today is UNVERIFIED. The Sclera import story is blocked until the rights holder is identified and grants use; the symbol-set adapter must stay swappable so another set can replace Sclera without code changes outside the adapter.
