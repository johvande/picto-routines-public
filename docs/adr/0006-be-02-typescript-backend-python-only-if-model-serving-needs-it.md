# ADR-0006: TypeScript backend, Python only if model serving needs it

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: BE-02
- Related register items: LLM-02, PDF-01
- MVP-blocking: Yes

## Context

Question: Backend language and framework.

Options considered: (a) TypeScript (Node, e.g. Fastify/NestJS); (b) Python (FastAPI); (c) Both: TS app plus Python AI/render service.

Trade-offs: (a) one language with frontend, weaker ML tooling; (b) best ML and embeddings tooling, two languages in repo; (c) clean split, more deployment units.

## Decision

Recommendation accepted as written: (c) only if LLM-02 needs Python serving; otherwise (a) with LLM calls behind an HTTP interface.

## Consequences

- apps/api is TypeScript on Node (Fastify is the starter default).
- Model, embedding and STT servers run as separate HTTP services; the app talks to them through adapters.
- A Python service is added only when a serving need cannot be met over HTTP from an existing server; that needs a new ADR.
