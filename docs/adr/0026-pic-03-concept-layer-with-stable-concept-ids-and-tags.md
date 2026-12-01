# ADR-0026: Concept layer with stable concept IDs and tags

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: PIC-03
- Related register items: PIC-02, LLM-06, DM-01
- MVP-blocking: Yes

## Context

Question: Symbol metadata model.

Options considered: (a) Per set: ID, file, licence, attribution, keywords per language; (b) Plus a canonical concept layer mapping symbols across sets; (c) Plus categories, part-of-day tags, style flags (colour/BW).

Trade-offs: (a) minimal; (b) enables set swap and cross-language memory; (c) better retrieval and filtering, metadata work per set.

## Decision

(b) canonical concept layer with stable concept IDs, plus category, part-of-day and colour/BW tags.

## Consequences

- Concept IDs are the stable key in routines and per-child memory; symbol IDs are swappable.
- Each symbol carries category, part-of-day and colour/BW tags.
- Mapping symbols to concepts is part of every set import and needs review tooling.
