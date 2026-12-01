# ADR-0003: Capture on phone, layout and print on desktop

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: PLT-03
- Related register items: brief step 1 (interviews)
- MVP-blocking: No

## Context

Question: Primary device for editing.

Options considered: (a) Desktop/laptop first; (b) Phone first; (c) Both equal.

Trade-offs: (a) matches print flow, voice less natural; (b) matches voice capture, editing grids on small screens is hard; (c) highest design cost.

## Decision

Recommendation accepted as written: (b) capture on phone, (a) layout and print on desktop, with one shared responsive UI. Validate in parent interviews.

## Consequences

- One responsive UI; the capture flow is designed phone-first, the layout and print flow desktop-first.
- Parent interviews validate this; findings may adjust the flow without a new stack decision.
