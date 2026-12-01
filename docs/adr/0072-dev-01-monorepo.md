# ADR-0072: Monorepo

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: DEV-01
- Related register items: BE-02
- MVP-blocking: Yes

## Context

Question: Repo structure.

Options considered: (a) Monorepo (apps/web, apps/api, packages/schema, packages/renderer, packages/symbols, evals); (b) Multiple repos.

Trade-offs: (a) one context for Claude Code, shared schema; (b) separation, cross-repo changes are harder.

## Decision

Recommendation accepted as written: (a) with pnpm/turborepo or uv workspaces as needed.

## Consequences

- One repo with apps/, packages/, evals/, infra/ (see docs/repo-layout.md).
- pnpm workspaces plus Turborepo are the starter default.
