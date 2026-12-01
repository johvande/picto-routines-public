# ADR-0035: ICU MessageFormat with files in repo, LLM drafts plus native review

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: I18N-02
- Related register items: PLT-02
- MVP-blocking: Yes

## Context

Question: UI translation tooling.

Options considered: (a) ICU MessageFormat with i18next/FormatJS plus files in repo; (b) Plus a TMS (e.g. Weblate, Crowdin); (c) LLM translation with human review.

Trade-offs: (a) standard, plural and gender rules handled; (b) workflow for translators, extra tool; (c) fast, quality risk for a care product.

## Decision

Recommendation accepted as written: (a) plus (c) for drafts, native review before a language goes live; self-hosted Weblate later.

## Consequences

- UI strings use ICU MessageFormat (i18next or FormatJS) stored in the repo.
- LLM-drafted translations are marked unreviewed until a native reviewer signs off.
- A TMS such as self-hosted Weblate can be added later.
