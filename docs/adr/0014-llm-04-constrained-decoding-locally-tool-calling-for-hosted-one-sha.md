# ADR-0014: Constrained decoding locally, tool calling for hosted, one shared schema

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: LLM-04
- Related register items: DM-02, LLM-05
- MVP-blocking: Yes

## Context

Question: Structured output enforcement.

Options considered: (a) JSON Schema with constrained decoding (grammar) on local model; (b) Tool/function calling; (c) Free text plus parser and retry.

Trade-offs: (a) guaranteed valid JSON, depends on serving stack support; (b) portable across Claude and local, schema still must be validated; (c) fragile.

## Decision

Recommendation accepted as written: (a) locally and (b) for Claude, both validated against one shared JSON Schema; reject and retry once on failure.

## Consequences

- Every model response is validated against the shared schema in packages/schema.
- On a validation failure the harness retries once, then returns a typed error to the UI.
- Adapters declare whether they support grammar-constrained output or tool calling.
