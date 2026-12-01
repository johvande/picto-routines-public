# ADR-0010: DB-backed job queue

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: BE-06
- Related register items: BE-04
- MVP-blocking: No

## Context

Question: Async job handling (LLM, STT, PDF rendering).

Options considered: (a) Synchronous requests; (b) DB-backed job queue (e.g. pg-boss, Graphile Worker); (c) Redis queue.

Trade-offs: (a) simplest, risks timeouts on slow local models; (b) no extra infra; (c) fast, one more service.

## Decision

Recommendation accepted as written: (b).

## Consequences

- LLM, STT and PDF jobs run through a PostgreSQL-backed queue (pg-boss or Graphile Worker), with no extra infrastructure.
- Jobs are idempotent and keyed so retries do not duplicate exports.
