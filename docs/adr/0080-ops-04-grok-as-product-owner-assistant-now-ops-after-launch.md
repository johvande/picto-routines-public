# ADR-0080: Grok as product owner assistant now, ops after launch

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:29 CET
- Register ID: OPS-04
- Related register items: DEV-05
- MVP-blocking: No

## Context

Question: Grok's role.

Options considered: (a) Product owner assistant: backlog, specs, acceptance criteria, release notes; (b) Product owner with decision rights within guardrails; (c) Plus ops: monitoring triage, support drafts.

Trade-offs: (a) safe, Johan stays decision owner; (b) faster, needs clear limits; (c) more automation, needs access and alert routing.

## Decision

(a) Grok is product owner assistant now (backlog, specs, acceptance criteria, release notes; Johan is decision owner); add (c) ops after launch.

## Consequences

- Grok maintains backlog, specs, acceptance criteria and release notes; Johan is the decision owner.
- Ops duties (monitoring triage, support drafts) are added after launch.
