# Picto routines (working title)

Picto routines turns a spoken or typed daily routine into a printable set of pictogram cards. It is built for parents of autistic children, starting with parents in Flanders.

A parent says or types something like *"Ochtend voor Lukas: opstaan, plassen, aankleden, ontbijt, tanden poetsen, jas aan, fiets naar school"*. The app splits it into steps, matches each step to a licensed pictogram, and lets the parent swap symbols, rename, reorder and add times or done boxes. It then makes a print-ready PDF in one of four layouts (vertical strip, horizontal row, cut-out cards, "Eerst / Dan") on A4, Letter, A5 or a custom size.

It is a planning and printing tool. It makes no therapy, treatment or medical claims.

## Status

**Early prototype.** It runs locally on one machine and is not hosted anywhere. Don't use it with real children's data yet. See `docs/security-review.md` for what still has to happen before hosting.

## How it works

- **Language model for structure only.** A model turns the routine text into structured steps that are checked against a JSON Schema. It never draws or picks symbols. The default is a local open model via Ollama; hosted providers sit behind one interface and need an explicit opt-in for non-EU processing.
- **Symbols are looked up, not generated.** Each step maps to a stable concept (for example `hygiene.brush-teeth`), and a symbol-set adapter supplies the picture. Pictograms can be swapped per child.
- **Deterministic PDFs.** Rendering uses pinned [Typst](https://typst.app) templates, so the same routine gives the same PDF.
- **Privacy by design.** Voice recordings are deleted right after transcription. Routine content never goes into logs. Child profiles hold a nickname and an optional age band, and never any health information. See `docs/privacy-requirements.md`.
- **Languages.** Dutch (Flemish) first, with the pipeline built for all Latin-script EU languages.

Stack: React + TypeScript PWA, Fastify API (modular monolith), PostgreSQL with pgvector, S3-compatible storage, Typst. More detail in `docs/architecture.md`.

## Pictograms and licences

- **Sclera** is the planned launch set. Sclera pictograms are licensed CC BY-NC 2.0 BE (non-commercial), and the current rights holder is being verified. **No Sclera images are in this repository.** They are imported locally for development, and every PDF page carries the attribution footer.
- The **fixture set** in `packages/symbols/adapters/fixture/` is a set of generated CC0 placeholder pictures, used for development and tests.
- **Fonts** in `packages/renderer/fonts/` (Andika, Atkinson Hyperlegible, Noto Sans) are under the SIL Open Font License; each folder has its `OFL.txt`.

## Licence

The code is under the [MIT licence](LICENSE). Fonts and pictogram sets keep their own licences, as listed in `LICENSE` and above.

## Documentation

| Topic | File |
|---|---|
| Project rules and constraints | `CLAUDE.md` |
| Architecture | `docs/architecture.md` |
| Decisions (ADRs) | `docs/adr/` |
| Routine format | `packages/schema/` |
| Symbol import contract | `docs/symbol-set-spec.md` |
| Language model harness | `docs/llm-harness-spec.md` |
| PDF templates and print rules | `docs/template-spec.md` |
| Evals and thresholds | `docs/evals.md` |
| Privacy requirements | `docs/privacy-requirements.md` |
| Security review | `docs/security-review.md` |
| Backlog and open questions | `docs/backlog.md`, `docs/open-questions.md` |

# Running it locally

## Validate the schemas

```
pnpm schema:validate
```

Examples in `packages/schema/examples/` must validate; fixtures in `packages/schema/invalid/` must be rejected. Types in `packages/schema/src/generated/` are generated from the schemas; after a schema change run `pnpm --filter @picto/schema generate` (a test fails on drift). Symbol IDs in the examples start with `EXAMPLE-` and are placeholders until a real set is imported.

## Local dev stack

`pnpm dev` starts the compose stack in `infra/compose/dev.yml`, creates the two buckets, then runs web and api. The stack keeps running when you stop web and api with Ctrl+C.

| Service | What | Host address |
|---|---|---|
| `postgres` | PostgreSQL 17 with pgvector (BE-04) | `127.0.0.1:55432`, database and user `picto` |
| `s3` | Silo (maintained MinIO fork), S3-compatible; buckets `symbols` (anonymous read) and `private` (BE-05) | `http://127.0.0.1:59000` |
| `llm` | Ollama (LLM-05), OpenAI-compatible `/v1` | `http://127.0.0.1:51434` |
| `embeddings` | Second Ollama instance for the embedding model (PIC-05) | `http://127.0.0.1:51435` |
| `stt` | Speaches, Whisper-class STT (STT-01), OpenAI-compatible `/v1` | `http://127.0.0.1:58000` |
| api | Fastify | `http://127.0.0.1:3000`, dependency health at `/health/dependencies` |
| web | Vite | `http://localhost:5173` |

Commands:

```
pnpm dev          # stack + web + api
pnpm dev:apps     # web + api only, no container runtime needed
pnpm dev:env      # add missing local credentials to infra/compose/.env (no containers)
pnpm dev:down     # stop the stack (data volumes are kept)
pnpm dev:models   # one-time model download (calls outside services, see below)
```

No service in `dev.yml` calls an outside API; `infra/src/dev-compose.test.ts` fails if one does. Two things do come from the internet, on purpose and only when you run them: the container images on the first `pnpm dev` (Docker Hub and ghcr.io) and the models in `pnpm dev:models` (registry.ollama.ai and huggingface.co). Neither sends user data.

### First run on macOS

On a Mac with Apple Silicon. Steps 1 and 2 happen once.

1. **Node and pnpm.** Node 22 or newer, then `corepack enable` so the pnpm version from `package.json` is used.

2. **A container runtime with `docker compose`.** Which one is open question S03-1 in `docs/open-questions.md` (check the Docker Desktop licence terms first). Install one:
   - Colima (free, open source, recommended in S03-1):
     ```
     brew install colima docker docker-compose
     ```
     Then add the Compose plugin folder to `~/.docker/config.json`, as `brew info docker-compose` shows:
     ```
     "cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]
     ```
     Start the VM with enough memory for the models:
     ```
     colima start --vm-type vz --vz-rosetta --cpu 6 --memory 16 --disk 100
     ```
   - OrbStack: install from orbstack.dev or `brew install --cask orbstack`, then open it once. Free for personal use; commercial use needs a paid licence.
   - Docker Desktop: install from docker.com or `brew install --cask docker`, then open it once. Check its subscription terms first.
   - Podman: `brew install podman podman-compose`, `podman machine init --memory 16384 && podman machine start`. Needs the Docker compatibility socket for `docker compose`; least tested with this stack.

   Check with `docker compose version`.

3. **Install and start.**
   ```
   pnpm install
   pnpm dev
   ```
   The first run writes `infra/compose/.env` with random local credentials (gitignored, never commit it), pulls the images, waits until every service is healthy, creates the buckets and starts web and api.

4. **Models.** Open `infra/compose/.env` and fill in the three model names. No model is picked in the repo: the product models are chosen by eval (LLM-03, PIC-05, STT-01). Suggested dev-only values are in open question S03-3, for example (the LLM value passes the live Lukas test, S12b-4):
   ```
   PICTO_DEV_LLM_MODEL=qwen2.5:7b-instruct
   PICTO_DEV_EMBEDDING_MODEL=bge-m3
   PICTO_DEV_STT_MODEL=Systran/faster-whisper-small
   ```
   Then download them once and restart:
   ```
   pnpm dev:models
   pnpm dev
   ```

5. **Check.** Open `http://127.0.0.1:3000/health/dependencies`. It returns 200 with `"status": "ok"` when every dependency is up, and 503 with a reason per dependency otherwise (`unconfigured`, `unreachable`, `timeout`, `pgvector_missing`, `bucket_missing`, `model_missing`, ...).

Notes:

- Containers on macOS cannot use the Apple GPU, so Ollama and STT run on the CPU. Fine for development, slow for large models.
- If a port is taken, stop the other program; the ports are fixed in `dev.yml` and `infra/src/dev-env.ts` (a test keeps them in sync).
- If an image tag is not found on the first pull, the pinned tag needs a bump (open question S03-4); update `dev.yml` and `models.yml` and run `pnpm test`.
- Start over with empty data: `pnpm dev:down`, then `docker volume ls` and remove the `picto-dev*` volumes.

### Demo on the Mac GPU

The `llm` container runs on the CPU, so a routine takes minutes and hits the API's 30 s limit. For a demo, the router can use the Ollama app that runs on the Mac itself, with the GPU (QA1-4). Drafts then take about 13 s, or about 30 s for the first one, while the model loads.

1. Once: install Ollama from ollama.com, then create the dev model. This is `qwen3:8b` with a 16k context, because the step prompt is about 6.2k tokens and Ollama silently cuts anything over its 4096-token default (QA1-2):
   ```
   ollama pull qwen3:8b
   ollama create qwen3-ctx16k -f infra/ollama/qwen3-ctx16k.Modelfile
   ```
   The pull calls registry.ollama.ai. Nothing else about the Mac's Ollama changes.
2. Start with the Mac providers file. It points at `127.0.0.1:11434`, turns thinking off (ADR-0086) and allows 60 s per call:
   ```
   PICTO_LLM_PROVIDERS_CONFIG=$PWD/config/providers.dev-mac.json \
   PICTO_LLM_BASE_URL=http://127.0.0.1:11434 PICTO_LLM_MODEL=qwen3-ctx16k \
   pnpm dev
   ```
   The router reads only the providers file. The two other variables point the health check (`/health/dependencies`) at the same server.
3. Undo: start `pnpm dev` without the variables, and remove the model with `ollama rm qwen3-ctx16k`.

Drafting also needs the embedding model and an imported symbol set. The development profile uses Sclera, which needs the import and index first (open question S06-7).

## Login in development (S-19)

Parents log in with an email magic link and can add a passkey after that (ADR-0083). Locally:

1. `pnpm dev:env` adds a random `PICTO_DEV_AUTH_SECRET` to `infra/compose/.env` if it is missing (an older `.env` from before S-19 has none). It prints the file path only. The API gets it as `PICTO_AUTH_SECRET`. A second secret, `PICTO_DEV_AI_KEY_SECRET`, is added the same way and reaches the API as `PICTO_AI_KEY_SECRET` (it encrypts parents' own AI keys, ADR-0089). Never commit the file; secrets for a hosted setup are set on the host, never in the repository.
2. `pnpm db:migrate` creates the `auth_*` tables of the accounts module.
3. Open `http://localhost:5173/login` (use `localhost`, not `127.0.0.1`: passkeys do not work on an IP address).

No email is sent: the email provider is still open (ADR-0083 A4), and the API uses an in-memory dev mailbox that only logs "magic link queued". To see the link in your terminal, start the apps with `PICTO_DEV_MAILBOX_PRINT_LINKS=1` (development or test profile; ignored when `NODE_ENV=production`). Login is off in other profiles and without a database; `/v1/auth/*` then answers 503.

## Staging site on this Mac (phone over HTTPS)

`scripts/staging-up.sh` builds the production images and serves the PWA and the API on one origin, then opens a Cloudflare tunnel so a phone can reach it. Steps, env vars and the security notes are in `docs/staging.md`.

## Database and symbol library

With the stack running (S-05):

```
pnpm db:migrate                                  # apply module SQL migrations
pnpm symbols:import --set fixture --version 1.2.0  # migrate, seed MVP concepts, import the fixture set
pnpm test:db                                     # pnpm test with the stack's database and S3 settings
```

These scripts read the stack settings from `infra/compose/.env` through `infra/scripts/stack-env.ts` and never print them. Without that file (CI) they use the environment as is. Plain `pnpm test` skips the database and S3 tests.

The fixture set (`packages/symbols/adapters/fixture/`) is one generated CC0 placeholder SVG per concept in `evals/concepts/mvp-concepts.json`, for development only. After changing the concept list, run `pnpm --filter @picto/symbols fixture:generate`, bump `FIXTURE_VERSION` and update `FIXTURE_BUNDLE_CHECKSUM` (in `adapters/fixture/index.ts`; a test prints the new value), because an imported version is immutable. The import report goes to `imports/<setId>-<setVersion>-report.json` (gitignored).
