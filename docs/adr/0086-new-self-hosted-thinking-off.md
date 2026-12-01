# ADR-0086: Self-hosted model thinking off by configuration

- Status: Accepted
- Date: 2026-11-28
- Deciders: Johan, 28 Nov 2026 (option A chosen 08:34 CET, record accepted 08:53 CET)
- Register ID: new
- Related register items: LLM-04, LLM-05, LLM-07, OPS-05, C6
- MVP-blocking: No

## Context

Question: what to do with a reasoning ("thinking") model on the self-hosted provider.

- The dev model `qwen3:8b` writes hidden reasoning before its answer. In the label stage (`localise-labels`, output budget 64 + 168 tokens per step) the reasoning fills the whole budget, so the answer comes back empty and the stage fails validation twice (open questions S12-1, QA1-3).
- Measured in the QA loop of 27 Nov 2026 on the Mac's GPU, 11 synthetic routines, 16k context (QA1-2), `parse-steps@1.1.0`:

  | | failures | step split | concepts | median per routine |
  |---|---|---|---|---|
  | thinking on | 2 of 11 | 82% | 72% | 174 s |
  | thinking off | 0 of 11 | 100% | 89% | 9 s |

- Ollama's OpenAI-compatible endpoint ignores `think: false` and honours `reasoning_effort: "none"` (checked on Ollama 0.12.6, the pinned dev image, and 0.40.13).
- Options considered:
  - (A) A provider setting that turns thinking off; the adapter picks the wire field.
  - (B) A non-thinking dev model: a model change, so evals and an ADR, and the Qwen3 measurements are lost.
  - (C) Keep thinking and raise output budgets and timeouts: a prompt config change, about 3 minutes per routine, against the "under a minute" goal (C1).
  - (D) `/no_think` in the prompt: a prompt change that only Qwen understands, which ties the prompt to one model family (C6).

## Decision

Option A. `selfHosted.thinking` in the providers config: `false` makes the self-hosted adapter send `reasoning_effort: "none"`. Absent or `true` sends nothing new, so other servers see the same request as before. `config/providers.example.json`, the file `pnpm dev` runs on, sets `thinking: false`. The setting is part of the harness cache key (LLM-07), so an answer produced with thinking on is never served with it off, or the other way round.

## Consequences

- On the Mac's GPU the Lukas live test (both stages) takes about 13 s warm and 29 s cold (first call loads the model). The Lukas sentence (nl-001) gives 7 of 7 concepts with `qwen3:8b` at a 16k context (live test, 28 Nov 2026), the same result `qwen2.5:7b-instruct` gave in S12b-4.
- Edit eval (`edit-patch@1.1.0`, tuning set, 46 cases, same model and setting): 100% valid, 83% outcome, move 95% (19 of 20). Swap is 0 of 4 on outcome. This is not compared with the earlier holdout figure (92% move outcome, qwen2.5:7b-instruct), because the set and the model differ.
- The prompts and the output budgets do not change.
- Hosted providers are unchanged; their reasoning settings are out of scope.
- Follow-up: vLLM probably ignores `reasoning_effort` for Qwen3 and needs `chat_template_kwargs: { enable_thinking: false }` instead (not verified here). Add that wire field to the adapter, behind the same setting, when the GPU host is set up (S-35). Check it against the production server before relying on it.
- Follow-up: the model choice itself stays with the S-31 eval (LLM-03).
