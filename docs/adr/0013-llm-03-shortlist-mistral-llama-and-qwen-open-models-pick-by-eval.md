# ADR-0013: Shortlist Mistral, Llama and Qwen open models, pick by eval

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: LLM-03
- Related register items: QA-02, LLM-02
- MVP-blocking: Yes

## Context

Question: Which local model family.

Options considered: (a) Mistral open-weight models; (b) Llama family; (c) Qwen family; (d) Small fine-tuned model for step parsing.

Trade-offs: (a) EU vendor, multilingual focus (EU language coverage UNVERIFIED per language); (b) large ecosystem, licence terms to check (UNVERIFIED); (c) strong structured output reputation (UNVERIFIED for small EU languages); (d) cheapest and most consistent, needs training data.

## Decision

Recommendation accepted as written: shortlist (a), (b), (c); pick by eval score on QA-02 per language. Consider (d) after real data exists.

## Consequences

- The model choice is data, held in config per language, picked by QA-02 scores.
- Licence terms of each candidate are checked before production use.
- A small fine-tuned parser is reconsidered once real (opt-in) data exists.
