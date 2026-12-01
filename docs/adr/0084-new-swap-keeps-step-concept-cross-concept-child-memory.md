# ADR-0084: A swap keeps the step's concept, child memory may hold a picture of another concept

- Status: Accepted
- Date: 2026-11-01
- Deciders: Johan, 1 Nov 2026 14:03 CET
- Register ID: new
- Related register items: PIC-06, PIC-04

## Context

Question (open question S23-9): what happens when a parent swaps a step's picture to a symbol of another concept?

The S-23 picker lists every symbol, so a parent can give "Tanden poetsen" (`hygiene.brush-teeth`) the picture of `hygiene.wash-hands`. Until now `swap` set the step's `conceptId` to the picture's concept (the label stayed), and `remember()` stored wash-hands for wash-hands, which changed nothing. The next time "tanden poetsen" parsed to `hygiene.brush-teeth` the old picture came back, so the correction did not stick (PIC-06), and the step's concept no longer matched its label, which matters for localisation and evals. The S10-8 b check (`remember()` and `setAccountDefault()` refuse a symbol that does not map to the concept, `SymbolNotForConceptError`) made a fix impossible without a decision.

Constraints: C1 (parents tweak routines), C2 (the LLM never picks symbols; a hand swap stays a parent action, LLM-01), C4 and section 10 of CLAUDE.md (only enabled, licensed symbols on a card), ADR-0026 (concept layer) and ADR-0029 (memory keyed on concept ID, surviving set swaps).

Options considered:

- (a) Keep the step's concept and label, and allow a child-memory entry that maps the step's concept to a symbol of another concept, so the correction sticks the next time that concept is parsed for that child. Cost: the concept check of S10-8 b no longer guards child-memory writes, so the enabled-set and licence checks must guard every route that writes child memory.
- (b) Keep today's behaviour (the step takes the picture's concept) and say in the picker that the step changes meaning. Cost: the parent's correction never sticks, and steps drift away from their labels.

## Decision

Option (a). On a swap to a picture of another concept the step keeps its `conceptId` and label and stores the picture, and child memory remembers that picture for the step's concept. Account defaults keep the concept check: `setAccountDefault()` and `remember()` with `markAccountDefault` still refuse a symbol that does not map to the concept.

Amendment (open question S23b-0, decided by Johan, 1 Nov 2026: option (c)): `match()` reads child memory under the model's concept hint only, so a swap to a picture of another concept is remembered only when the step's concept came from that hint. The routine document records this per step as `conceptFromHint` (routine schema 1.1.0, set by `assembleRoutine` when the step's `conceptId` equals the hint; absent means false, as in every 1.0.0 document). A swap to a symbol that maps to the step's concept is remembered as before. Otherwise the swap is stored on the step and nothing is remembered.

## Consequences

- S10-8 b check changes. `remember()` (packages/retrieval `createSymbolMemory`) accepts any symbol that is known in its set version (maps to at least one concept there) and throws `UnknownSymbolError` for an unknown symbol, set or version (API: 422 `symbol-not-enabled`). `SymbolNotForConceptError` (API: 422 `symbol-not-for-concept`) is now thrown only for an account default: `setAccountDefault()` is unchanged, and `remember()` with `markAccountDefault` refuses a symbol of another concept and writes neither row. A new `check()` runs the checks of `remember()` without writing.
- Lookup: at the child level, in the stored set, a stored symbol answers while it maps to any concept of the active version (before: to the step's concept). The account level is unchanged. A same-concept child choice whose symbol was remapped to another concept in a new version now still answers; the store cannot tell it from a cross-concept choice.
- What still guards a cross-concept pick: the `SymbolUsePort` check (`createPgSymbolUseCheck`: set and version enabled in the deployment profile; in a release profile set row and symbol record with `commercialUseCleared` true) on every route that writes child memory: the `swap` and `add` edits and the S-22 pick route `PUT /v1/children/:childId/symbols/:conceptId`, always before any write. Then the known-symbol check in `remember()` and `check()`. The schema patterns and the database checks on `symbol_id` stay as they are; no migration.
- Order of an edit (S23-10 b): symbol use check, `check()`, `append()`, then `remember()`. On a version conflict nothing is stored in child memory. When `remember()` fails after a successful append, the edit stands (201) and child memory stays as it was.
- Same or other concept is decided on the server, never from the page's `conceptId`: the swap's `check()` runs with `markAccountDefault`, which refuses a symbol that does not map to the step's concept without writing (`checkedSwap` in the API routines module).
- A pick of one of the 3 candidates on an unresolved step is a `swap` too, so it keeps the step's concept (the model's hint or the best candidate's, S12-8). It is remembered under it when the picture maps to that concept or the concept is the hint; a step without a hint never reads child memory, so nothing is lost there.
- `add` is unchanged: the new step takes the concept the page sends and the picture is remembered for it.
- The `conceptId` field of a `swap` edit stays in the request (the web page sends the picture's concept) but is no longer stored on the step.
- This narrows a consequence of ADR-0029 (PIC-06, "memory is keyed on concept ID, so it survives set swaps") for cross-concept choices only; ADR-0029 itself is unchanged.
- Follow-ups (docs/open-questions.md section 30): child memory is read under the model's concept hint while a resolved step stores retrieval's concept, so a cross-concept entry could land under a concept that is not read for that step (S23b-0, decided: the amendment above); a cross-concept child choice does not follow a set swap (in another set the step's concept is looked up again, so the step's own symbol answers); keeping it across sets would need the picture's concept in the row (a migration, not done). A failed `remember()` after the append is not reported to the page or logged.
