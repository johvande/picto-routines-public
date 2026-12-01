# ADR-0020: Self-hosted Whisper-class STT

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: STT-01
- Related register items: BE-01, QA-03
- MVP-blocking: Yes (for voice input)

## Context

Question: STT engine.

Options considered: (a) Self-hosted Whisper-class open model; (b) Self-hosted Mistral Voxtral-class model (UNVERIFIED availability and licence); (c) Hosted EU STT API; (d) Browser/OS speech recognition.

Trade-offs: (a) broad language list, quality in Maltese, Irish and other small languages UNVERIFIED; (b) EU vendor, coverage UNVERIFIED; (c) less ops, data processing contract needed; (d) free, data may go to Apple/Google, inconsistent across devices.

## Decision

Recommendation accepted as written: (a) self-hosted, aligned with local-first rule. Measure WER per language before declaring a language supported.

## Consequences

- STT runs as its own HTTP service in the EU, behind an STT adapter.
- A language is only voice-enabled after its WER passes QA-03.
- Text input works for every language even where voice is not yet enabled.
