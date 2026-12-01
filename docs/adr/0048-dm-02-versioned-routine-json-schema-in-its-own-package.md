# ADR-0048: Versioned routine JSON Schema in its own package

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: DM-02
- Related register items: LLM-04, PDF-02
- MVP-blocking: Yes

## Context

Question: Routine document schema.

Options considered: (a) Versioned JSON Schema for Routine (steps: concept ID, symbol set, symbol ID, label, locale, optional time, notes, done-box flag) plus layout params; (b) Relational tables per field.

Trade-offs: (a) same schema for LLM output, storage and renderer; (b) strict, more joins and migrations.

## Decision

Recommendation accepted as written: (a), schema in its own package with a `schemaVersion` field and migrations.

## Consequences

- packages/schema holds the routine schema, generated TypeScript types and migrations.
- LLM output, storage and renderer all use this one schema.
- Breaking changes bump schemaVersion and ship a migration with tests.
