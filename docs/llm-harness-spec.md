# LLM harness spec

Decisions: LLM-01 to LLM-09, PRV-04, MON-03, OPS-05.

## 1. What the model does

The model turns text into structured steps. It never outputs symbol IDs and never draws. It may suggest one layout from the closed enum.

## 2. Two stages (LLM-06)

**Stage 1: normalise.** Input: transcript or typed text, locale, optional per-account vocabulary (child nickname, local words). Output (JSON, validated):

```json
{ "steps": [ { "intent": "brush teeth", "conceptHint": "hygiene.brush-teeth", "time": "07:30", "notes": null } ],
  "partOfDay": "morning", "layoutSuggestion": "vertical-strip" }
```

`intent` is a short English canonical phrase used for cross-language matching. `conceptHint` must be an ID from the concept list sent in the prompt, or null.

**Stage 2: localise.** Input: stage 1 output and target locale. Output: one short label per step in the target locale, max 80 characters, in the parent's wording where possible.

Retrieval then fills symbols (PIC-04) and the API assembles the routine document (`packages/schema/routine.schema.json`).

## 3. Prompt files

- Location: `packages/llm/prompts/<promptId>/<semver>/` with `system.md`, `examples/<locale>.jsonl`, `output.schema.json`.
- Prompt IDs: `parse-steps`, `localise-labels`, `edit-patch`, `stt-postcorrect`, `label-check`.
- Every generated routine stores `provenance.promptId` as `<promptId>@<semver>`.
- Any change to a prompt file bumps its version and triggers the eval gate (OPS-05).

## 4. Provider interface and routing (LLM-02)

- Adapters: `self-hosted` (OpenAI-compatible HTTP to Ollama, llama.cpp or vLLM), `openrouter`, `openai`, `gemini`, `anthropic`, `mistral`.
- Config per adapter: endpoint, model ID per locale, region (`eu` or `non-eu`), capabilities, eval score per locale, enabled flag.
- Routing order: self-hosted. If it fails or the locale is not enabled on it, try fallbacks in configured order, skipping any `non-eu` provider unless the user opted in. Every routing decision is recorded as a metric without content.
- Thinking: `selfHosted.thinking: false` asks a reasoning model to skip its hidden reasoning (`reasoning_effort: "none"` on Ollama's OpenAI endpoint). Absent or `true` sends nothing. The example config sets `false`; see ADR-0086.
- Credentials: server-side secrets. Bring-your-own key or subscription per parent is an open question (see open-questions.md); do not build it until decided.

## 5. Structured output (LLM-04)

- Self-hosted: grammar-constrained decoding from the JSON Schema where the server supports it.
- Hosted: tool or function calling with the same schema.
- Always validate the response with the shared validator (`validateRoutine()` and `validateRoutinePatch()` from `@picto/schema`). On failure retry once with the validation error appended. On a second failure return a typed `LLM_OUTPUT_INVALID` error; the UI offers manual entry.

## 6. Determinism and caching (LLM-07)

- Temperature 0, fixed seed when supported.
- Cache key: SHA-256 of NFC-normalised input, locale, prompt ID with version, model ID, provider, and the self-hosted thinking setting (ADR-0086). TTL and deletion follow the routine retention; deleting an account deletes its cache entries.
- Evals measure consistency across 3 reruns with the cache off.

### Provider prompt caching (Anthropic)

The `anthropic` fallback asks the API to cache the stable start of each request. Code: `packages/llm/src/adapters/prompt-cache.ts`. Open questions PC-1 to PC-4 in `open-questions.md` section 37.

- **What is cached.** Tools, system and the few-shot examples only. These are the same for every call of one prompt version, locale and vocabulary. The parent's text is never cached. Caching does not change the model output.
- **Breakpoint.** One `cache_control` marker on the last stable block. With examples, that is the last example message. Without examples, it is the system block, sent as a text block array. The request names how many messages are examples (`fewShotMessages`, set in `stage.ts`). The adapter never marks the final message, and a schema retry keeps the marker on the same example. At most 4 markers are allowed; the helper asserts it.
- **Minimums.** Below the model's minimum prefix nothing is cached. 512 tokens for Sonnet 5.5, Opus 5.5, Haiku 5.5 and Opus 5. 1024 for Sonnet 5, Sonnet 4.6, Sonnet 4.5, Sonnet 4, Opus 4.8 and Opus 4. 2048 for Opus 4.7 and Haiku 3.5. 4096 for Haiku 4.5, Opus 4.5, Opus 4.6 and any unknown model. Snapshot IDs (`-YYYYMMDD` or `@…`) of those families use the same minimum; a newer minor version is unknown. The helper estimates tokens as characters divided by 4, on the low side. Below the minimum it sends no marker, so the body is byte-identical to a request without caching.
- **TTL.** Default on with the 5 minute TTL. Parents build routines in short bursts, and a 1 hour write costs 2x base input against 1.25x for 5 minutes. Config: optional `promptCache: { enabled, ttl: "5m" | "1h" }` on the `anthropic` fallback entry only. Other entries refuse it.
- **Usage.** `promptTokens` is the total input: `input_tokens` plus `cache_creation_input_tokens` plus `cache_read_input_tokens`. So quota, logs and cost math compare with and without caching. `cacheWriteTokens` and `cacheReadTokens` come next to it. Other adapters do not set them; the `llm.call` log record shows 0 for them, and null when the call failed. No content is logged.
- **Context size.** Every call is one turn, and inputs are capped at the API boundary. The harness never trims user content to fit a window.
- **Not changed.** The response cache above (LLM-07) is separate and unchanged. Routing stays local-first. The `anthropic` fallback stays disabled until the provider gate clears it (PRV-04, processor register).

## 7. Edit by instruction (LLM-08)

Prompt `edit-patch` (version 1.0.0 since S-30, `packages/llm/prompts/edit-patch/1.0.0/`) gets the current routine (title; per step the ID, label, concept ID and time) and the instruction, and returns operations: `add` (after a step ID or first; a new step ID, concept ID from the closed vocabulary, label, optional time), `remove`, `move` (after a step ID or first) and `update` (label, concept ID or time; null clears a time). The patch schema also allows durations, but prompt 1.0.0 leaves them out: the editor does not show durations, so the parent could not see such a change in the diff. Ops apply in order. The model never outputs a symbol (LLM-01).

- `createRoutinePatcher` (`packages/llm/src/edit-patch.ts`) validates the answer against the prompt's output schema with the vocabulary as the only concept IDs, then `checkPatchTargets`: every named step exists at that point of the ops, a new step ID was never used, a step does not move after itself, at least one and at most 40 steps remain. A failure is retried once with the issue paths (no values); a second failure is `LlmOutputInvalidError`. The result is wrapped as `routine-patch.schema.json` 1.0.0 (`schemaVersion`, `baseRoutineId`) and checked with `validateRoutinePatch()`.
- Instruction limit: 1000 characters after NFC and trim (`MAX_INSTRUCTION_CHARS`, equal in the API). Same router, quota, temperature, seed and per-account cache as parse (sections 4 to 6); the cache key covers the routine steps and the instruction.
- `createRoutinePatches` (`routine-patches.ts`) adds the label check (LLM-09) on new labels and a `resolve()` that asks retrieval for the picture of an added step or a step whose concept changed, with that concept as hint. Neither writes child memory: a patch is not a parent's pick (ADR-0084).
- The API (`apps/api/src/modules/routines/patches.ts`, routes `POST .../routines/:routineId/patches` and `.../patches/apply`) answers the proposed routine and a `proposalId` without storing the routine; it keeps a short-lived proposal record (IDs, patch digest, the model's provenance). Apply must name that proposal with the same patch and version (409 `proposal-expired` otherwise, one apply per proposal); it re-resolves the pictures, applies the patch to the same version and appends the next version with provenance `inputMode: edit-instruction`, the edit prompt and model, and `leftEu` kept true once any version left the EU (PRV-04). Steps no op names stay the same objects, so they are byte-identical in the new version. A patch that names an unknown step is answered 502 `parse-failed` on propose and 422 with the refusal code on apply.
- Live check: `edit-patch.live.test.ts` (skipped unless `PICTO_LLM_LIVE_TEST=1`, like the Lukas test). Eval cases for edits: S-31 (S30-2, decided 2 Nov 2026); accepted in the ADR-0018 addendum.

## 8. Safety (LLM-09)

Output is limited to labels and concept hints. Prompt `label-check` (or a rule list) flags labels that are inappropriate for a child's card; flagged labels need parent confirmation before printing.

## 9. Quotas (MON-03)

Per-user quotas on LLM and STT calls, enforced in the router. Fallback calls count the same.
