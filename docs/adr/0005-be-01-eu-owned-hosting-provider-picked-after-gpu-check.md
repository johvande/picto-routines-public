# ADR-0005: EU-owned hosting provider, picked after GPU check

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:24 CET
- Register ID: BE-01
- Related register items: LLM-02, PRV-03
- MVP-blocking: Yes

## Context

Question: Hosting provider and region.

Options considered: (a) EU-owned cloud (Hetzner, Scaleway, OVHcloud); (b) US hyperscaler EU region (AWS, Azure, GCP); (c) Belgian/local provider.

Trade-offs: (a) EU jurisdiction, simple, fewer managed services, GPU availability varies (UNVERIFIED per provider); (b) richest managed services, US CLOUD Act exposure to explain in DPIA; (c) strongest local story, smallest ecosystem.

## Decision

(a) EU-owned provider (Hetzner, Scaleway, OVHcloud shortlist), EU-only regions; final pick after a GPU availability and price check for the self-hosted model.

## Consequences

- All runtime data stays in EU-only regions of Hetzner, Scaleway or OVHcloud.
- The final provider is chosen after the GPU availability and price check; infrastructure code must not assume one provider until then.
- US hyperscalers are out for the MVP, which simplifies the privacy assessment.
