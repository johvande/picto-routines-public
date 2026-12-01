# ADR-0039: NFC plus accent-insensitive search with locale collation

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: I18N-06
- Related register items: PIC-04
- MVP-blocking: No

## Context

Question: Text normalisation in search (diacritics, case, Maltese and other special letters).

Options considered: (a) Unicode NFC plus accent-insensitive search with locale collation; (b) Exact match.

Trade-offs: (a) robust; (b) misses matches.

## Decision

Recommendation accepted as written: (a).

## Consequences

- All text is NFC-normalised on input.
- Keyword search is case- and accent-insensitive and uses locale collation, including Maltese and other special letters.
