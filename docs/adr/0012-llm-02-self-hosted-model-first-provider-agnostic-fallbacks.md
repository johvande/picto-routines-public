# ADR-0012: Self-hosted model first, provider-agnostic fallbacks

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:23 CET
- Register ID: LLM-02
- Related register items: BE-01, PRV-04, QA-02
- MVP-blocking: Yes

## Context

Question: Model hosting: local versus hosted.

Options considered: (a) Self-hosted open-weight model on EU GPU; (b) Claude API only; (c) Self-hosted primary, Claude API fallback; (d) Other EU hosted API (e.g. Mistral La Plateforme).

Trade-offs: (a) matches Johan's rule and data residency, GPU cost and ops burden; (b) best quality and least ops, data leaves EU unless EU processing is available (UNVERIFIED); (c) matches fleet rule, two paths to test; (d) EU vendor, another dependency. Gemini excluded per Johan.

## Decision

Self-hosted open model on EU GPU is primary. Fallback via OpenRouter and via individual commercial providers, either through an account or API key: OpenAI (ChatGPT), Google (Gemini), Anthropic (Claude), Mistral. Implementation: one provider-agnostic LLM interface with adapters (self-hosted, OpenRouter, OpenAI, Gemini, Anthropic, Mistral), per-provider config and eval scores (QA-02). Note: Gemini support here is a product feature for end users; Johan's own fleet rule (no Gemini for his bots) is separate. Open follow-ups for PRV-04: which data goes to fallbacks, opt-in UX, DPAs per provider, EU processing options, and whether 'via account' means bring-your-own key/subscription by the parent.

## Consequences

- One LLM interface with adapters: self-hosted, OpenRouter, OpenAI, Gemini, Anthropic, Mistral.
- Each adapter has its own config, data-region metadata and eval score (QA-02); an adapter cannot be enabled for a language without a passing eval.
- Fallbacks only receive child data after per-user opt-in when the provider processes outside the EU (PRV-04).
- Gemini is a supported end-user option in the product.
- Open: what 'via account' means (parent brings own key or subscription) and the opt-in UX.
