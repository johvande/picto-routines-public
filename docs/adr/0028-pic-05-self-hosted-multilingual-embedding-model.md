# ADR-0028: Self-hosted multilingual embedding model

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: PIC-05
- Related register items: PIC-04, LLM-02
- MVP-blocking: Yes

## Context

Question: Embedding model.

Options considered: (a) Self-hosted multilingual open model (e.g. multilingual-e5 or BGE-M3 class); (b) Hosted embedding API; (c) None (keywords only).

Trade-offs: (a) local and EU, quality per language UNVERIFIED; (b) less ops, data leaves the system; (c) simplest, weakest.

## Decision

Recommendation accepted as written: (a).

## Consequences

- Embeddings are computed in the EU by a self-hosted model behind an embedding adapter.
- Embedding model and index version are recorded so the index can be rebuilt reproducibly.
- Quality per language is measured in QA-02 before a language is enabled.
