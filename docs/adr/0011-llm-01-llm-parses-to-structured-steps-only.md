# ADR-0011: LLM parses to structured steps only

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: LLM-01
- Related register items: PIC-04, LLM-04
- MVP-blocking: Yes

## Context

Question: Role of the LLM.

Options considered: (a) Parse input to structured steps only; (b) Also choose pictos directly; (c) Also suggest layout and wording.

Trade-offs: (a) smallest surface, most deterministic; (b) model may invent IDs, harder to test; (c) helpful, more drift.

## Decision

Recommendation accepted as written: (a) plus layout suggestion from a closed enum. Picto choice stays in the retrieval layer (PIC-04).

## Consequences

- The LLM outputs step labels, concept hints and a layout suggestion from the closed template enum.
- The LLM never outputs symbol IDs; retrieval (PIC-04) picks symbols.
- Tests assert that no symbol ID from model output reaches a routine.
