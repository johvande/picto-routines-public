# infra

- `compose/dev.yml`: local dev stack (S-03). Started by `pnpm dev`. First run: root `README.md`, "First run on macOS".
- `compose/models.yml`: one-time model download for the dev stack (`pnpm dev:models`). The only file here that calls outside services.
- `compose/postgres/init/`: SQL run once when the Postgres volume is created (enables pgvector).
- `scripts/dev.ts`: the `pnpm dev`, `dev:apps`, `dev:down` and `dev:models` commands.
- `src/compose-policy.ts`: static checks on compose files (pinned images, loopback ports, no outside calls), tested in `src/dev-compose.test.ts`.
- `docker/`: production Dockerfiles (`api.Dockerfile`, `web.Dockerfile`) and `compose.staging.yml` for the laptop staging site. Runbook: `docs/staging.md`.
- `tofu/`: OpenTofu, provider module chosen after the GPU host pick (Q3)

No workflow or script in this folder creates cloud resources. Johan applies OpenTofu plans.
