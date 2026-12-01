# ADR-0046: Preview as rasterised PDF pages, debounced

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: PDF-07
- Related register items: PDF-01
- MVP-blocking: No

## Context

Question: On-screen preview.

Options considered: (a) Render the real PDF and show it; (b) HTML approximation; (c) Rasterised PDF pages as images.

Trade-offs: (a) exact, slower; (b) fast, can differ from print; (c) exact and fast to display, server cost.

## Decision

Recommendation accepted as written: (c), debounced on edit.

## Consequences

- The preview shows images of the real PDF pages, so preview equals print.
- Rendering is debounced on edit to limit server load.
