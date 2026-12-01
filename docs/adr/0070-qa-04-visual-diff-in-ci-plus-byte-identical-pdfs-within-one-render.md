# ADR-0070: Visual diff in CI plus byte-identical PDFs within one renderer version

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: QA-04
- Related register items: PDF-01
- MVP-blocking: Yes

## Context

Question: PDF determinism check.

Options considered: (a) Byte-identical PDFs (fixed metadata, dates, IDs); (b) Visual diff of rasterised pages.

Trade-offs: (a) strict, may break on harmless changes; (b) robust, tolerance to tune.

## Decision

Recommendation accepted as written: (b) in CI, plus (a) within one pinned renderer version.

## Consequences

- PDF metadata, dates and IDs are fixed so byte-identical output is possible within one Typst version.
- CI compares rasterised pages with a tuned tolerance.
