# ADR-0089: Bring your own AI key (Claude, Grok, Gemini)

- Status: Proposed (Johan asked for it on 30 Nov 2026; this ADR records the design for his review)
- Date: 2026-11-30
- Deciders: Johan
- Register ID: new
- Related register items: LLM-02, LLM-04, LLM-07, PRV-04, DM-04, C6, C7, C8, open question Q5

## Context

Johan, testing as a parent, wants a real settings option to use his own AI account instead of the app's own model: first Claude via an Anthropic API key, then also Grok (xAI) and Gemini (Google). Open question Q5 asked whether hosted providers run on server-side keys only or whether parents bring their own key. The self-hosted model in the EU (Ollama in development) must stay the private default (C7, C8).

Constraints that shape the design:

- C8 and PRV-04: routine text about a child must not leave the EU without the parent's explicit opt-in. All three providers process outside the EU (xAI documents only a global and a US endpoint; Anthropic and Google route globally by default).
- CLAUDE.md section 9: no keys, routine content or labels in logs, the client bundle or PDFs.
- C6: no lock-in; every provider sits behind `LlmProvider`.
- LLM-04: structured output by tool calling, validated against the shared schema, one retry.
- Current models refuse some of the request fields the S-13 adapters send. Checked on 30 Nov 2026: Claude Opus 4.7 and later, Sonnet 5 and later and Haiku 5.5 return HTTP 400 for a non-default `temperature`; Claude Opus 5.5, Sonnet 5.5 and Fable 5.1/5.2 also refuse a forced `tool_choice`. Google strongly recommends the default temperature (1.0) for every Gemini 3 model. xAI documents no `seed`, refuses `stop` and penalties on its reasoning models, and bills reasoning tokens as output.

Options considered:

1. Server-side keys only (status quo). The parent cannot test their own account; the register row needs our own DPA with each provider.
2. Parent's key held in the browser and sent with every request. The key would sit in browser storage and travel with every call; harder to keep out of logs and other tabs.
3. **Parent's key stored server-side, encrypted per account, used by the router for that parent only.**

## Decision

Option 3. A parent can store one personal key for Claude (`anthropic`), Grok (`xai`) or Gemini (`gemini`), with a model from a short list. The router tries that provider first for that parent, only while the non-EU opt-in (PRV-04) is on, and falls back to the configured route (self-hosted first) when the call fails.

Details:

- **Storage.** Table `account_ai_keys` in the accounts module (migration 0011): one row per account, provider, model, the last four characters, and the key encrypted with AES-256-GCM. The encryption key is derived with HKDF-SHA256 from `PICTO_AI_KEY_SECRET`, a secret of its own (security review H-4): rotating the login secret leaves stored keys readable, and one leaked secret does not expose both logins and keys. The API refuses to start without it outside the `development` and `test` profiles, refuses one shorter than 32 characters or equal to `PICTO_AUTH_SECRET`, and only those two profiles fall back to the login secret. Each row records `key_version` (the version of the secret that sealed it), so a rotation keeps the old secret for reading, seals new rows with the new one and can re-encrypt old rows. Account ID, provider and version are bound in as associated data, so a row moved to another account or provider does not decrypt. Deleted with the account (explicit delete plus `ON DELETE CASCADE`).
- **API.** `GET/PUT/DELETE /v1/settings/ai` and `POST /v1/settings/ai/test`, same login and Origin checks as the opt-in routes. A key is stored only while the non-EU opt-in is on. The key never comes back: answers carry provider, model and the last four characters. Errors are fixed codes.
- **Router.** New optional `PersonalProviderReader`, read live per call with the opt-in read timeout; a failed or slow read means "none" (configured route). The parent's provider goes through the same rules as a fallback: the stricter region wins, non-EU needs the opt-in (checked again in the router), one quota unit per call, `leftEu` recorded. Log records keep the closed shape (provider, model, timings, codes). The harness skips its cache while a personal provider is on, so an older answer from the default model is not served instead.
- **Connection test.** One structured call with fixed, content-free text through the same adapter and request shape the routines use. Answers `ok` or a reason code (`invalid-key`, `rate-limited`, `unavailable`, `bad-response`).
- **New provider ID `xai`.** Added to `PROVIDER_IDS`, the adapter regions (`non-eu`), the provider gate lists, the routine schema's `provenance.modelProvider` enum (additive) and the display names. Its adapter is the OpenAI-compatible one against `https://api.x.ai/v1` (Chat Completions), with no temperature, seed or token limit, `reasoning_effort: "low"` and `tool_choice: "required"`. It stays disabled as a server-side fallback; the processor register has a row for it.
- **Request shape for current models.** Anthropic: for Claude IDs of Opus 4.7 and later, Sonnet 5 and later, Haiku 5 and later, Fable and Mythos, no `temperature`, `tool_choice: auto` with a one-line instruction in the system text, `output_config.effort: "low"`, `max_tokens` at least 16,000 (thinking counts toward it; only generated tokens are billed), and the server-side refusal fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`) on Opus 5 and later, Sonnet 5.5 and Fable 5.1/5.2. Older and placeholder IDs keep the S-13 body. Gemini: for `gemini-3*` and later, no `temperature` and `maxOutputTokens` at least 16,000. The shared schema and validation are unchanged (LLM-04).
- **Model lists (checked 30 Nov 2026).** Claude: `claude-opus-5-5` (default), `claude-sonnet-5-5`, `claude-haiku-5-5` (Anthropic model overview). Grok: `grok-4.7` (default, "latest" on the xAI pricing page), `grok-4.3`. Gemini: `gemini-3.8-flash` (default, stable), `gemini-4-argon` (stable flagship), `gemini-3.5-flash-lite` (stable) (Gemini models page). Changing a list is a model change under OPS-05.
- **Where it runs.** Login, and so this setting, is on only in the `development` and `test` profiles today (no email provider yet). Nothing here enables a server-side fallback.

## Consequences

- Johan can test Claude, Grok or Gemini with his own key from the privacy settings page; the app's own model stays the default for every parent who does nothing.
- Determinism (LLM-07) is weaker on these providers: no seed on Anthropic or xAI, default temperature on Gemini 3 and current Claude models. Answers are not cached while the personal provider is on. The harness validation and one retry still apply.
- With a parent's own key, the parent has their own contract with the provider. Whether the app is then a processor for that call, and what the privacy notice must say, is a legal question: **Q5 stays open for the legal review before any public release.** Until then this stays limited to the profiles where login runs (development and test).
- The adapters' request shapes for current models are written from the providers' documentation, not recorded (S13-1). The connection test is the first real exchange; Johan runs it with his own keys. Fixtures stay synthetic until re-recorded.
- Evals (QA-02) have not been run on these providers or models; OPS-05 asks for an eval pass before any of them becomes a server-side fallback.
- Follow-ups: legal review of Q5; re-record fixtures for `anthropic`, `xai` and `gemini` with Johan's keys (content-free prompts); decide whether to show "made with {provider}" on a routine; a release-profile switch for this setting once login runs in staging.
