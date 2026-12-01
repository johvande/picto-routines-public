# ADR-0075: Docker images, staging and production, infra as code

- Status: Accepted
- Date: 2026-10-30
- Deciders: Johan, 30 Oct 2026 22:22 CET
- Register ID: DEV-04
- Related register items: BE-01
- MVP-blocking: Yes

## Context

Question: Environments and deploy.

Options considered: (a) Docker images, staging and production, deploy on merge to main with manual promote; (b) PaaS push-to-deploy; (c) Kubernetes.

Trade-offs: (a) portable, matches flexibility; (b) simplest, provider lock-in; (c) overkill for MVP.

## Decision

Recommendation accepted as written: (a) with infrastructure as code (OpenTofu/Terraform).

## Consequences

- Every service ships as a Docker image.
- Merges to main deploy to staging; production is a manual promote.
- Infrastructure is written in OpenTofu.
