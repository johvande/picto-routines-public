# ADR-0036: Script-agnostic code, Greek and Cyrillic smoke tests now

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: I18N-03
- Related register items: PDF-04, PIC-04
- MVP-blocking: Yes (architecture), No (shipping)

## Context

Question: Script readiness (Greek, Cyrillic) and future languages.

Options considered: (a) Unicode everywhere, script-agnostic code, fonts and tests for Greek/Cyrillic added now but language disabled; (b) Latin only now, retrofit later.

Trade-offs: (a) small upfront cost, avoids rework; (b) cheaper now, retrofit risk in fonts, search, sorting, PDF.

## Decision

Recommendation accepted as written: (a). Add Greek and Bulgarian sample routines to the test suite as a smoke test from day one.

## Consequences

- No code assumes Latin script, including search, sorting, PDF and fonts.
- Greek (el) and Bulgarian (bg) sample routines run in the test suite from day one, with the locales disabled for users.
