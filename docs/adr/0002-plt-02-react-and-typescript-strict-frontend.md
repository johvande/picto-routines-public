# ADR-0002: React and TypeScript strict frontend

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: PLT-02
- Related register items: DEV-01
- MVP-blocking: Yes

## Context

Question: Frontend framework.

Options considered: (a) Next.js (React); (b) SvelteKit; (c) Nuxt (Vue).

Trade-offs: (a) largest ecosystem and most familiar to Claude Code, heavier; (b) lean and fast, smaller ecosystem; (c) middle ground, fewer i18n/a11y libraries than React.

## Decision

Recommendation accepted as written: (a) React with Next.js or Vite, TypeScript strict.

## Consequences

- apps/web uses React with TypeScript in strict mode.
- Starter pack default is Vite plus React (SPA/PWA) because the API is a separate service; Next.js stays allowed if Johan prefers it.
- React i18n and accessibility libraries are available (I18N-02, A11Y-01).
