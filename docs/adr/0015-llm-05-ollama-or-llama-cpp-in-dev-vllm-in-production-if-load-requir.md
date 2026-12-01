# ADR-0015: Ollama or llama.cpp in dev, vLLM in production if load requires

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: LLM-05
- Related register items: LLM-02, BE-01
- MVP-blocking: Yes

## Context

Question: Model serving stack.

Options considered: (a) vLLM; (b) llama.cpp / Ollama; (c) Hugging Face TGI.

Trade-offs: (a) high throughput, needs GPU; (b) simple, runs on CPU or small GPU, lower throughput; (c) mature, licence and feature set to check (UNVERIFIED).

## Decision

Recommendation accepted as written: (b) for dev and prototype, (a) for production if load requires.

## Consequences

- The self-hosted adapter speaks an OpenAI-compatible HTTP API so both servers fit.
- docker compose for dev runs Ollama; production serving is picked with the GPU host.
