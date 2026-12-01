# ADR-0055: Retention: voice deleted, user-controlled data, 12-month inactive purge

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:25 CET
- Register ID: PRV-05
- Related register items: DM-01
- MVP-blocking: Yes

## Context

Question: Retention and deletion.

Options considered: (a) Voice deleted after transcription, photos and routines kept until user deletes, account deletion purges all; (b) Fixed retention periods.

Trade-offs: (a) matches brief and user control; (b) predictable, may delete wanted routines.

## Decision

(a) voice deleted after transcription, photos and routines kept until user deletes, account deletion purges all; inactive accounts purged after 12 months with a warning email first; export-my-data feature.

## Consequences

- Voice is deleted right after transcription.
- Photos and routines stay until the parent deletes them; account deletion purges all.
- Accounts inactive for 12 months are purged after a warning email.
- An export-my-data feature is part of the MVP.
