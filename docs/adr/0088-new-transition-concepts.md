# ADR-0088: Four transition concepts in the concept list

- Status: Accepted
- Date: 2026-11-30
- Deciders: Johan, 30 Nov 2026 (concepts approved 09:18 CET, ADR requested 12:21 CET)
- Register ID: new
- Related register items: PIC-03 (ADR-0026), PIC-04, PIC-06, OPS-05, C4, C6
- MVP-blocking: No

## Context

Parent research (30 Nov 2026) showed that the hardest moments in a routine are often the switch from one activity to the next, not the steps themselves. Parents asked for cards they can hold up at that moment: "all done", "stop", "5 more minutes" and "change".

OPS-05 asks for an ADR when the symbol set or concept list changes, because new concepts can pull ordinary steps away from the concept they match today (retrieval and LLM normalisation).

Options:

1. **Add four concepts to the concept list** under a new category `transition`, so they work like every other concept (swap, child memory, picker, PDF).
2. **A separate "extra cards" feature** outside the concept list. More code, a second path for symbols and licences, and no child memory.
3. **Wait** until the Sclera files are picked. Keeps the demo without the feature parents asked for.

## Decision

Option 1. The concept list becomes version 1.1.0 with `transition.all-done` (Klaar), `transition.stop` (Stop), `transition.five-more-minutes` (Nog 5 minuten) and `transition.change` (Verandering), part of day `any`. The fixture set becomes 1.2.0 with a symbol for each. The symbol picker shows them under "Overgangen".

## Consequences

- The cards use the normal concept path: no new module, no special case in the renderer, and the symbol-set adapter interface is unchanged (C6).
- The Sclera concept map does not map them yet. Until four Sclera files are picked by hand (never a red or red-cross file), a Sclera import lists them under `conceptsWithoutSymbols` and they show only with the fixture set. Tracked in `docs/open-questions.md` PR-1.
- The live LLM and retrieval evals (`pnpm eval --suite llm --locale nl-BE`) were not run, because there is no model in the cloud container. They must run on the Mac before the next release; a drop under threshold reverts or narrows this change (for example "stoppen met spelen" must not match `transition.stop`).
- The fixture bundle checksum and `FIXTURE_VERSION` changed, so `config/symbol-sets.json`, the README and `docs/architecture.md` name fixture 1.2.0.
