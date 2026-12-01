# ADR-0068: Per-language LLM and retrieval eval sets, Dutch first

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: QA-02
- Related register items: LLM-03, PIC-04, I18N-01
- MVP-blocking: Yes

## Context

Question: LLM and retrieval eval set.

Options considered: (a) 50 to 100 routines in Dutch (brief); (b) Per language set with shared canonical expectations; (c) Synthetic plus real (opt-in) routines.

Trade-offs: (a) quick start; (b) required to ship each language; (c) scale, needs review.

## Decision

Recommendation accepted as written: (b), starting with (a) for Dutch, then translated and native-reviewed sets per language. Metrics: schema validity, step split accuracy, picto top-1 accuracy, consistency across reruns. Thresholds to set by Johan.

## Consequences

- evals/ holds a Dutch set of 50 to 100 routines first, then native-reviewed sets per language.
- Metrics: schema validity, step split accuracy, symbol top-1 accuracy, consistency across reruns.
- Pass thresholds are set by Johan; proposed starting values are in docs/evals.md.
