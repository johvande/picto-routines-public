# ADR-0043: Child-friendly font with EU Latin, Greek and Cyrillic, Noto fallback

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: PDF-04
- Related register items: I18N-03, A11Y-03
- MVP-blocking: Yes

## Context

Question: Fonts.

Options considered: (a) Noto Sans family (wide Latin, Greek, Cyrillic coverage); (b) Andika (SIL, literacy-oriented, Greek/Cyrillic coverage UNVERIFIED); (c) Atkinson Hyperlegible (legibility focus, Greek/Cyrillic coverage UNVERIFIED).

Trade-offs: (a) safe coverage, neutral look; (b) child-friendly letterforms; (c) high legibility, coverage risk.

## Decision

Recommendation accepted as written: verify coverage of all three; default to a child-friendly font with full EU Latin plus Greek and Cyrillic, Noto as fallback. Embed subset fonts in every PDF.

## Consequences

- Font coverage of Andika, Atkinson Hyperlegible and Noto Sans is verified by a script before a default is set.
- PDFs embed subset fonts; nothing depends on system fonts.
