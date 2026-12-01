# ADR-0030: Per-symbol licence data, PDF footer and credits page

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:24 CET
- Register ID: PIC-07
- Related register items: PDF-03
- MVP-blocking: Yes

## Context

Question: Licensing and attribution handling.

Options considered: (a) Licence metadata per symbol, auto footer on PDF; (b) Global attribution page only; (c) Both.

Trade-offs: (a) meets CC BY-SA attribution per print; (b) may not meet licence terms for printed outputs (UNVERIFIED); (c) safest.

## Decision

(c) per-symbol licence metadata, automatic attribution footer on every PDF, plus a credits page; legal check on the Sclera agreement terms (modified/recoloured symbols, printed PDFs).

## Consequences

- Every symbol record carries licence and attribution fields.
- Every PDF page prints an attribution footer built from the symbols on it (PDF-03).
- The app has a credits page listing all sets and licences.
- A legal check of the signed Sclera terms (modified or recoloured symbols, printed PDFs) may change the footer wording.
