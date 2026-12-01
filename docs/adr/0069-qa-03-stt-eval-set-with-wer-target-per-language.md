# ADR-0069: STT eval set with WER target per language

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: QA-03
- Related register items: STT-01
- MVP-blocking: Yes (for voice)

## Context

Question: STT eval set.

Options considered: (a) Recorded sample utterances per language with WER target; (b) Vendor-reported numbers.

Trade-offs: (a) real evidence; (b) not representative of parents at home.

## Decision

Recommendation accepted as written: (a).

## Consequences

- Recorded sample utterances per language with a WER target.
- Voice input for a language is only enabled when its WER passes.
