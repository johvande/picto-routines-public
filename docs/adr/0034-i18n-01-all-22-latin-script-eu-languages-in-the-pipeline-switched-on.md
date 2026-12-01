# ADR-0034: All 22 Latin-script EU languages in the pipeline, switched on per eval pass

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:24 CET
- Register ID: I18N-01
- Related register items: QA-02, PIC-03, STT-01
- MVP-blocking: Yes

## Context

Question: MVP launch languages.

Options considered: (a) Dutch only; (b) Dutch, French, German (Belgium's three); (c) All 22 Latin-script EU official languages; (d) (b) in UI, all Latin-script languages in input.

Trade-offs: (a) focused, contradicts "EU languages from the start"; (b) covers Belgium; (c) matches Johan's statement, eval and keyword metadata per language is the cost; (d) staged quality.

## Decision

(c) all 22 Latin-script EU official languages in architecture and pipeline from day one; each language switched on for users only when its evals (QA-02, QA-03) pass.

## Consequences

- config/locales.json lists the 22 locales with status flags: disabled, internal, beta, enabled.
- A locale reaches enabled only when its QA-02 (and for voice QA-03) evals pass.
- Every pipeline step (UI strings, keywords, prompts, evals, fonts) is per locale from day one.
