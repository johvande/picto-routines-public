# ADR-0027: Hybrid retrieval, child memory first, pick 1 of 3 when unsure

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: PIC-04
- Related register items: BE-04, QA-02, PIC-03
- MVP-blocking: Yes

## Context

Question: Matching and retrieval method.

Options considered: (a) Keyword lookup; (b) Multilingual embeddings plus vector search; (c) Hybrid keyword plus embeddings with re-rank; (d) LLM picks from top-k shortlist.

Trade-offs: (a) predictable, misses synonyms; (b) robust to phrasing, quality depends on model per language (UNVERIFIED); (c) best balance; (d) good accuracy, cost and drift.

## Decision

(c) hybrid keyword plus embeddings with re-rank, per-child memory first, "pick 1 of 3" below the confidence threshold.

## Consequences

- Order: per-child memory, account default, hybrid keyword plus embedding search with re-rank.
- Below the confidence threshold the step stays unresolved and the UI shows exactly 3 candidates.
- The threshold is configuration, tuned with QA-02.
