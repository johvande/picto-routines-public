# ADR-0041: JSON parameters into code templates

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: PDF-02
- Related register items: PDF-01, DM-02
- MVP-blocking: Yes

## Context

Question: Template system.

Options considered: (a) Templates as code in renderer language; (b) Declarative layout spec (JSON) rendered by one engine; (c) Both: JSON parameters into code templates.

Trade-offs: (a) flexible, developer-only changes; (b) easy to add layouts, limited expressiveness; (c) balanced.

## Decision

Recommendation accepted as written: (c). MVP templates per brief: vertical strip, horizontal row, cut-out cards, now/next, plus "done" box and duplicate location card options.

## Consequences

- Four MVP templates: vertical strip, horizontal row, cut-out cards, now/next.
- Options include done box and duplicate location card.
- Templates are versioned; routines pin templateVersion.
