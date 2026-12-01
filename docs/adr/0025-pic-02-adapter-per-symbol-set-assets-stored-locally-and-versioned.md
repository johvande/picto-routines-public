# ADR-0025: Adapter per symbol set, assets stored locally and versioned

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:21 CET
- Register ID: PIC-02
- Related register items: BE-05, PIC-03
- MVP-blocking: Yes

## Context

Question: Picto library abstraction.

Options considered: (a) Internal "symbol set" module with adapter per set; (b) Hard-code one set; (c) External API at runtime (e.g. Open Symbols).

Trade-offs: (a) flexible, small upfront cost; (b) fastest, contradicts C4 and C6; (c) no hosting, runtime dependency and licence terms of the API (UNVERIFIED).

## Decision

(a) adapter per symbol set, assets imported, stored locally and versioned.

## Consequences

- Each set has an adapter with an import script that writes symbol metadata records (schema/symbol.schema.json) and assets to the symbol bucket.
- Each import has a set version; routines reference set ID, set version and symbol ID.
- No runtime dependency on external symbol APIs.
