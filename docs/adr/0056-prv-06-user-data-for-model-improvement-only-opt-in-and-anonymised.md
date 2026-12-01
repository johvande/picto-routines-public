# ADR-0056: User data for model improvement only opt-in and anonymised

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:29 CET
- Register ID: PRV-06
- Related register items: PRV-02, QA-02
- MVP-blocking: No

## Context

Question: Using user data to improve models and evals.

Options considered: (a) Never; (b) Opt-in, anonymised; (c) Default on.

Trade-offs: (a) simplest trust story, slower improvement; (b) balanced; (c) GDPR and trust risk with children's data.

## Decision

(b) opt-in, anonymised.

## Consequences

- No routine enters eval or training sets without opt-in.
- Opted-in data is anonymised before use; the pipeline is reviewed in the privacy assessment.
