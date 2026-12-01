# ADR-0078: Encrypted backups in a second EU location, RPO 1 hour, RTO 4 hours

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:29 CET
- Register ID: OPS-02
- Related register items: BE-01
- MVP-blocking: No

## Context

Question: Backups and recovery.

Options considered: (a) Daily encrypted DB backups in a second EU location, tested restore; (b) Provider snapshots only.

Trade-offs: (a) robust; (b) single-provider risk.

## Decision

(a) daily encrypted backups in a second EU location with tested restore; targets RPO 1 hour, RTO 4 hours (implies point-in-time recovery / WAL archiving, beyond daily dumps).

## Consequences

- Daily encrypted backups plus WAL archiving for point-in-time recovery, stored in a second EU location.
- Restores are tested on a schedule.
- RPO 1 hour and RTO 4 hours drive the database setup and the runbook.
