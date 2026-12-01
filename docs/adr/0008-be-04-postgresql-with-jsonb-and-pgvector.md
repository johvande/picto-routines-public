# ADR-0008: PostgreSQL with JSONB and pgvector

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: BE-04
- Related register items: PIC-04, DM-01
- MVP-blocking: Yes

## Context

Question: Database.

Options considered: (a) PostgreSQL (with pgvector); (b) PostgreSQL plus separate vector DB; (c) Document DB (e.g. MongoDB).

Trade-offs: (a) one store for routines and embeddings, mature, EU-hostable; (b) better vector scale, extra system; (c) flexible JSON, weaker relational integrity for accounts and billing.

## Decision

Recommendation accepted as written: (a) PostgreSQL with JSONB for routine documents and pgvector for picto retrieval.

## Consequences

- Routine documents are stored as JSONB, validated against packages/schema before every write.
- Symbol embeddings live in pgvector in the same database.
- No separate vector database in the MVP.
