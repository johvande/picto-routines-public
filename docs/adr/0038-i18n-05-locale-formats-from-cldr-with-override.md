# ADR-0038: Locale formats from CLDR with override

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: I18N-05
- Related register items: PDF-05
- MVP-blocking: No

## Context

Question: Locale formats (time, week start, paper default).

Options considered: (a) Derive from locale (CLDR); (b) User settings only.

Trade-offs: (a) correct defaults (24h, Monday start, A4 in EU, Letter in US); (b) manual.

## Decision

Recommendation accepted as written: (a) with override.

## Consequences

- Time format, week start and default paper size come from the locale.
- Parents can override each setting.
