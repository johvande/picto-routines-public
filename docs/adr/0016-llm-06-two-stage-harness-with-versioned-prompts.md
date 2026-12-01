# ADR-0016: Two-stage harness with versioned prompts

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: LLM-06
- Related register items: PIC-03, I18N-01, QA-02
- MVP-blocking: Yes

## Context

Question: Harness and prompt design.

Options considered: (a) One prompt per language; (b) One language-neutral prompt with few-shot examples per language; (c) Two-stage: normalise to canonical intent, then localise labels.

Trade-offs: (a) precise, 22+ prompts to maintain; (b) one artefact, weaker in small languages; (c) best consistency and enables cross-language picto memory, more steps.

## Decision

Recommendation accepted as written: (c). Version prompts in git, with prompt ID stored on every generated routine.

## Consequences

- Stage 1 normalises input to canonical intents (concept hints); stage 2 produces localised labels.
- Prompts live in packages/llm/prompts with an ID and semver; the prompt ID is stored on every generated routine.
- Prompt changes trigger the eval gate (DEV-03).
