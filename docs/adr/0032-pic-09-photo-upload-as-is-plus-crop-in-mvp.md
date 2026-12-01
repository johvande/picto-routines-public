# ADR-0032: Photo upload as-is plus crop in MVP

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: PIC-09
- Related register items: PRV-05
- MVP-blocking: No

## Context

Question: User photo and custom symbol handling.

Options considered: (a) Upload as-is; (b) Upload with crop and background clean-up; (c) Photo to symbol style conversion via image model.

Trade-offs: (a) simple; (b) better print look, more processing; (c) differentiator (Áigi offers it per brief), image model choice and child-photo privacy concerns.

## Decision

Recommendation accepted as written: (a) plus crop in MVP; (c) later after DPIA.

## Consequences

- Parents upload photos and crop them; photos stay in the private bucket.
- Photo-to-symbol conversion waits for the full DPIA.
