# ADR-0073: Private GitHub repository

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:25 CET
- Register ID: DEV-02
- Related register items: none
- MVP-blocking: Yes

## Context

Question: Source control host.

Options considered: (a) GitHub; (b) GitLab (EU self-host possible); (c) Cursor Origin.

Trade-offs: (a) best Claude Code and Actions integration; (b) data control; (c) depends on Johan's tooling preference.

## Decision

(a) private GitHub repo.

## Consequences

- Code lives in a private GitHub repo with GitHub Actions for CI.
- Branch protection on main requires the CI gates.
