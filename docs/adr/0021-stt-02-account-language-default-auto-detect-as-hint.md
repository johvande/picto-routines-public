# ADR-0021: Account language default, auto-detect as hint

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: STT-02
- Related register items: I18N-01
- MVP-blocking: No

## Context

Question: Language detection.

Options considered: (a) User picks language; (b) Auto-detect; (c) Default from account, auto-detect as hint.

Trade-offs: (a) reliable, extra step; (b) seamless, errors on short utterances and code-switching (common in Brussels); (c) balance.

## Decision

Recommendation accepted as written: (c).

## Consequences

- The account locale is the default STT language.
- Auto-detection only suggests a switch; it never overrides silently, which matters for code-switching in Brussels.
