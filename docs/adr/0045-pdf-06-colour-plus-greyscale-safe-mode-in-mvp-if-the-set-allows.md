# ADR-0045: Colour plus greyscale-safe mode in MVP if the set allows

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: PDF-06
- Related register items: PIC-03
- MVP-blocking: No

## Context

Question: Colour and B/W modes.

Options considered: (a) Colour only; (b) Colour plus greyscale-safe mode; (c) Plus high-contrast mode.

Trade-offs: (a) simplest; (b) saves ink, needs symbol variants or filter; (c) accessibility gain.

## Decision

Recommendation accepted as written: (b) in MVP if symbol set allows; (c) later.

## Consequences

- layout.options.colourMode supports colour and bw.
- BW uses set variants where they exist, otherwise a tested greyscale filter; high-contrast mode comes later.
