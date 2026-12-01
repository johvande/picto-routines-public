# ADR-0007: Modular monolith

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: BE-03
- Related register items: none
- MVP-blocking: Yes

## Context

Question: Architecture style.

Options considered: (a) Modular monolith; (b) Microservices; (c) Serverless functions.

Trade-offs: (a) simplest for Claude Code and one small team, clear module seams give flexibility; (b) independent scaling, high ops cost; (c) low idle cost, cold starts and GPU fit are poor.

## Decision

Recommendation accepted as written: (a) modular monolith with separate modules for LLM, picto library, renderer, STT, each behind an interface.

## Consequences

- One deployable API with modules: llm, stt, symbols, retrieval, renderer, routines, accounts, jobs.
- Modules talk only through exported interfaces; no cross-module database access.
- Any module can be split out later without changing callers.
