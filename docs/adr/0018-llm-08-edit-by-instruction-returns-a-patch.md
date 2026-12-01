# ADR-0018: Edit by instruction returns a patch

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: LLM-08
- Related register items: DM-02
- MVP-blocking: No
- Amended: 2026-11-02 (addendum below: prompt `edit-patch@1.0.0`, open question S30-1)

## Context

Question: Edit by instruction ("same as yesterday, but swimming after school").

Options considered: (a) LLM returns full new routine; (b) LLM returns a patch (add/remove/move ops) on the existing routine; (c) UI edits only in MVP.

Trade-offs: (a) simple, may silently change untouched steps; (b) safe and auditable, more schema work; (c) cheapest, loses a key differentiator.

## Decision

Recommendation accepted as written: (b), with JSON Patch-style ops in the schema.

## Consequences

- The LLM returns add, remove, move and update operations on step IDs (schema/routine-patch.schema.json, draft).
- The UI shows the patch as a diff before applying.
- Untouched steps cannot change; tests assert this.

## Addendum (2 Nov 2026): prompt `edit-patch@1.0.0`

- Deciders: Johan, 2 Nov 2026 08:42 CET (open questions S30-1, S30-2, S30-3, S30-4, S30-7, S30-8 and S30-11, all as recommended)
- Related: ADR-0016 (LLM-06, versioned prompts), ADR-0017 (LLM-07), ADR-0084, OPS-05, QA-02

### Context

S-30 (PR #71) added the first version of the prompt that turns an instruction into a patch. ADR-0016 decides the prompt format and names `parse-steps` and `localise-labels` only (S12-2). OPS-05 asks for an ADR on every prompt change, so `edit-patch@1.0.0` needs one before it runs outside dev and tests.

### Decision

1. `edit-patch@1.0.0` (`packages/llm/prompts/edit-patch/1.0.0/`: system prompt, output schema with the closed vocabulary filled in at run time, three synthetic nl-BE examples) is accepted as the edit prompt of this ADR. Its hash is `147a04a93c29634de80d196ba6cd81a6f4fe668c2383d02d16ba41a68855bd67` in `packages/llm/prompts/versions.lock.json`, and `ACTIVE_PROMPTS['edit-patch']` is `1.0.0`. Later versions follow ADR-0016: a new semver folder and lock line, never an edit of a released folder.
2. The prompt gets the current routine (title; per step the ID, label, concept ID and time) and the instruction, and returns `add`, `remove`, `move` and `update` ops on step IDs (patch schema 1.0.0). The model never outputs a symbol (LLM-01). Prompt 1.0.0 leaves durations out, because the editor does not show them. A failed answer is retried once with the issue paths only; a second failure is `LlmOutputInvalidError`.
3. Eval: edit cases join the S-31 Dutch set (S30-2). Metrics: valid patch rate, exact op match, untouched-step precision and new-step concept accuracy. Johan signs the thresholds in S-31; until then the prompt has no eval gate, and the CI eval path filter for `packages/llm/prompts/edit-patch/` is switched on with that sign-off.
4. Defaults kept as built in S-30: instruction at most 1000 characters after NFC and trim, at most 20 ops per patch (S30-3); apply asks retrieval again for the patched steps (S30-4); a concept change replaces the step's picture and writes nothing to child memory (S30-7); a patch always applies to the latest version of the open routine (S30-8); the proposal record for apply lives in process memory, IDs and patch hash only, no text (S30-11).

### Consequences

- OPS-05 holds for `edit-patch@1.0.0` once the S-31 edit cases pass the thresholds Johan signs. Until then the prompt stays limited to dev and tests, as today.
- The edit prompt ID and version are stored as provenance on every version made by an edit (`inputMode: edit-instruction`), like `parse-steps` on drafts (ADR-0016).
- The in-memory proposal store fits one API instance. Moving it to PostgreSQL or a signed token is needed before scaling out (open question S30-11).
- Follow-ups from the S-30 review are tracked in a separate issue; the server wiring of the patch routes stays open with S22-2 (S30-6).


## Addendum (2 Nov 2026): prompt `edit-patch@1.1.0`

- Deciders: Johan, 2 Nov 2026 (move prompt change about 17:35 CET; this addendum 19:37 CET, open question EP-1)
- Related: ADR-0016 (LLM-06, versioned prompts), OPS-05, QA-02, S-31, PR #86

### Context

On the dev model (qwen2.5:7b-instruct), `edit-patch@1.0.0` handled few Dutch move instructions. "Als laatste", "een plaats naar boven/onder" and "op plaats N" moved nothing or the wrong step, and moves often came with time changes nobody asked for. The model had to pick the `afterStepId` itself, which means counting positions.

### Decision

1. `edit-patch@1.1.0` (`packages/llm/prompts/edit-patch/1.1.0/`) is the active edit prompt. Its hash is `2e4ae6c6b2ff9d5a4c55ae5f12ff76bce8521dc26a8dc7fed016d0a7db0f6905` in `versions.lock.json`, and `ACTIVE_PROMPTS['edit-patch']` is `1.1.0`. The 1.0.0 folder and lock line are unchanged.
2. The model names a place in the parent's words instead of an `afterStepId`: `{after}`, `{before}`, `{at: first|last}`, `{shift: up|down}` or `{position: N}`. `packages/llm/src/edit-placement.ts` resolves the places in order to the `routine-patch` 1.0.0 form, so the patch schema, the API and `applyPatch` are unchanged. A place on an unknown step is a schema issue, and the normal single retry handles it. An answer in the 1.0.0 `afterStepId` form is refused.
3. Prompt rules: a move is one `move` and nothing else; "voeg toe"/"erbij" is one `add`; a time changes only when the instruction says one. There are six synthetic nl-BE examples: the three from 1.0.0 converted to `place`, plus before + first, last + one up, and position 2.
4. A deterministic guard (`packages/llm/src/edit-guards.ts`) drops time changes when the instruction names no time (nl and en; other locales keep every time). When nothing is left, the answer is retried with an issue.

### Eval

Dev model on the host, temperature 0 and seed 42 (deterministic), 2 Nov 2026. Cases are in `evals/edit/nl-BE/`. Outcome means the final routine is the expected one.

| set | category | cases | 1.0.0 | 1.1.0 |
|---|---|---|---|---|
| tuning | move | 20 | 35% | 95% |
| tuning | add | 6 | 33% | 67% |
| tuning | remove | 4 | 100% | 100% |
| tuning | rename | 4 | 75% | 100% |
| tuning | swap | 4 | 75% | 100% |
| tuning | time | 4 | 100% | 100% |
| tuning | multi | 4 | 25% | 75% |
| tuning | all | 46 | 52% | 91% |
| held-out | move | 12 | 50% | 92% |
| held-out | all, first 16 cases | 16 | 63% | 94% |
| held-out | glued Belgian times ("op 8u30", "om 10h15") | 5 | 80% | 100% |
| held-out | all | 21 | 67% | 95% |

Valid answers and untouched-step precision are 100% on 1.1.0 in every category. The prompt was tuned on the tuning set, so the held-out set (new routines and phrasings, never used for tuning) is the honest number. It holds only 21 cases; the 5 glued-time cases were added after the Cursor review of #86 found that the first time guard missed "17u30". The two 1.0.0 baselines differ: the tuning-set 1.0.0 run used the code on main (no placement code, no time guard), while the held-out 1.0.0 run used this change's code, so it already included the time guard.

### Consequences

- Known failures: the model sometimes rewrites a step label with the instruction text instead of moving it (tuning case `edit-nl-002`, "Verhaaltje voor het bad"; 1.0.0 does the same). In the demo dry runs, "Zet ontbijten op plaats 2." proposed two renames instead of a move. An add is sometimes placed after the wrong step. The parent always sees the proposal before applying it.
- No threshold yet: the edit eval has no pass gate until Johan signs the thresholds in S-31 (decision 3 of the 1.0.0 addendum still holds). The live runner asserts every move case and is red on 1 of 20 (`edit-nl-002`); it is not part of CI.
- Rollback: set `ACTIVE_PROMPTS['edit-patch']` back to `1.0.0`. The 1.0.0 folder is untouched, and `edit-placement.ts` passes 1.0.0 ops through unchanged. The time guard (`edit-guards.ts`) stays on after that switch; it applies to every edit-patch version, so a full rollback also removes its call in `edit-patch.ts`.
- Provenance on versions made by an edit now reads `edit-patch@1.1.0`.
