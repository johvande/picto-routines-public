# Agent instructions

Read `CLAUDE.md` first. That file is the detailed rule book for this repo. If this file and `CLAUDE.md` disagree, `CLAUDE.md` wins unless an ADR says otherwise.

## Cursor Cloud specific instructions

Cloud Agents: https://cursor.com/docs/cloud-agent/setup

`.cursor/environment.json` uses the Cursor schema keys `install` and `start` (not `startup`). `install` is idempotent: `corepack enable && pnpm install --frozen-lockfile` on Node 22. `start` brings up only Postgres and S3 from `infra/compose/dev.yml` the same way the `db` CI job does (`pnpm dev:env`, compose up `postgres` and `s3`, then the `s3-init` profile). No model service, no tunnel, no outside API.

### Commands

From `CLAUDE.md` section 5:

```
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm test:db
pnpm schema:validate
```

`pnpm test:db` needs the dev Postgres and S3 stack from `infra/compose/dev.yml`, the same as the `db` CI job in `.github/workflows/ci.yml`.

### Branching and PRs

- Branch name: `story/<issue>-<slug>`
- One issue per PR
- Keep the change around 400 lines max
- Johan reviews and merges. Do not merge your own PRs. Do not push to `main`.

### Stop and ask Johan

Stop and ask Johan after two red CI runs, and before secrets, paid services, or CI or branch-protection edits.

### Definition of done

See `docs/definition-of-done.md` and `CLAUDE.md` sections 7 and 9.
