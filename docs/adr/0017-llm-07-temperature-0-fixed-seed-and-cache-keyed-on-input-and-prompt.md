# ADR-0017: Temperature 0, fixed seed and cache keyed on input and prompt version

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:26 CET
- Register ID: LLM-07
- Related register items: LLM-05
- MVP-blocking: No

## Context

Question: Determinism settings.

Options considered: (a) Temperature 0 plus fixed seed where supported; (b) Sampling plus caching; (c) Both plus cache keyed on input and prompt version.

Trade-offs: (a) repeatable, though results can still vary across hardware; (b) more natural, less consistent; (c) same input gives same output from cache.

## Decision

Recommendation accepted as written: (c).

## Consequences

- Adapters send temperature 0 and a fixed seed where the provider supports it.
- A cache keyed on normalised input, locale, prompt ID and model ID returns identical output for identical requests.
- Cache entries hold no voice data and follow the routine's retention.
