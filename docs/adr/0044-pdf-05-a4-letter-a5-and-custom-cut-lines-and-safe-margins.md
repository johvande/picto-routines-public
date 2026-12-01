# ADR-0044: A4, Letter, A5 and custom, cut lines and safe margins

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: PDF-05
- Related register items: PDF-02
- MVP-blocking: Yes

## Context

Question: Paper sizes and print settings.

Options considered: (a) A4, Letter, A5 presets plus custom; (b) Add card stock sizes and multi-up cards per sheet; (c) Bleed and crop marks.

Trade-offs: (a) covers brief; (b) better for laminating; (c) home printers do not need bleed.

## Decision

Recommendation accepted as written: (a) plus cut lines and safe margins for home printers; "print at 100 percent" hint in UI.

## Consequences

- Paper presets plus custom millimetre sizes.
- Cut lines and home-printer safe margins in every template; the UI tells parents to print at 100 percent.
