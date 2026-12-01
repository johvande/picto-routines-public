# ADR-0023: LLM post-correction for custom vocabulary in MVP

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: STT-04
- Related register items: STT-01
- MVP-blocking: No

## Context

Question: Custom vocabulary (child names, local words like "boterhammen", "zwemles").

Options considered: (a) None; (b) Prompt/vocabulary biasing per account; (c) Post-correction by LLM.

Trade-offs: (a) simple, names misheard; (b) better accuracy, engine support varies; (c) works with any engine, can over-correct.

## Decision

Recommendation accepted as written: (c) in MVP, (b) later.

## Consequences

- Child names and local words are corrected by the LLM step using a per-account vocabulary list.
- Engine-level vocabulary biasing is a later improvement.
