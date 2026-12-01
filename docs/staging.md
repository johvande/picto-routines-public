# Staging site on the MacBook Pro

A production build of the PWA and the API, on this Mac, reachable from a phone over HTTPS. The phone and the API share one origin, so the session cookie and the service worker work. This is a test site for the UI and login. It is not the EU staging deploy (that waits on the GPU host and OpenTofu).

Do not put a real child's name, photo, voice or routine on it. The tunnel sends traffic through Cloudflare, which can be outside the EU. Use made-up data.

## What you need

- Apple Silicon Mac (MBP16, M1 Max or newer), macOS, Docker with `docker compose`.
- The same runtime as local dev. See README "First run on macOS" if Docker is not installed yet (Colima, OrbStack or Docker Desktop).
- Nothing from Cloudflare for a first try. A named tunnel is optional and needs a free Cloudflare account.

The images build for the architecture of the machine. On this Mac that is `linux/arm64`. CI builds `linux/amd64` from the same Dockerfiles.

## Start

From the repo root:

```bash
bash scripts/staging-up.sh
```

The first run builds both images. That takes a while. It then:

1. Writes `infra/docker/.env.staging` from `infra/docker/.env.staging.example` if the file is missing. The file is gitignored. Values that start with `change-me` are replaced with random secrets. The script does not print them.
2. Starts Postgres (with pgvector), Silo (S3-compatible), creates the `symbols` and `private` buckets, migrates, and imports the fixture symbol set (CC0 placeholders).
3. Starts nginx on `http://127.0.0.1:8080`. nginx serves the built PWA and proxies `/v1` to the API.
4. Starts a quick Cloudflare tunnel and prints an `https://….trycloudflare.com` URL.
5. Restarts the API with `PICTO_PUBLIC_URL` set to that URL, so magic links and passkeys are bound to it.

Open the public URL on the phone (Galaxy Z Fold, folded or unfolded). The browser asks for basic auth first. The user is in `.env.staging` (`STAGING_BASIC_AUTH_USER`, default `picto`). The password is `STAGING_BASIC_AUTH_PASSWORD` in the same file.

`http://127.0.0.1:8080` on the Mac shows the UI. The session cookie is `Secure`, so login only sticks on the https tunnel URL.

## Log in

No email provider is picked yet (ADR-0083 A4). The API can send through any SMTP provider (SEC-3, `PICTO_SMTP_*` in `.env.staging`); while `PICTO_SMTP_HOST` is empty it uses the dev mailbox below. The stack uses `PICTO_ENV=test`, which turns login on and enables the fixture symbol set. With `PICTO_DEV_MAILBOX_PRINT_LINKS=1` the API prints the magic link to its log. `NODE_ENV` is not set to `production`; if it were, the link would not be printed.

1. On the phone, open `https://<tunnel>/login` and enter any email address you control the spelling of. Nothing is sent to that address.
2. On the Mac:

```bash
docker compose -f infra/docker/compose.staging.yml --env-file infra/docker/.env.staging logs api | grep 'dev mailbox link'
```

3. Open that URL on the phone (same browser, already past basic auth) and confirm. The link contains a login token. Do not share the log, and do not commit it.

A quick-tunnel hostname changes when `cloudflared` starts again. Run `scripts/staging-up.sh` again so `PICTO_PUBLIC_URL` follows it. Passkeys are tied to the hostname, so a new quick URL means registering the passkey again. A named tunnel keeps the hostname.

## Named tunnel (optional)

1. In Cloudflare Zero Trust, create a tunnel. The public hostname is the origin you want, for example `https://picto.example.com`.
2. Set the tunnel's service URL to `http://web:8080`. That name is the nginx container on the compose network, not the Mac.
3. Put the tunnel token and the public origin in `infra/docker/.env.staging`:

```bash
CLOUDFLARE_TUNNEL_TOKEN=<token from the dashboard>
PICTO_PUBLIC_URL=https://picto.example.com
```

4. Run `bash scripts/staging-up.sh` again. The script sees the token and does not request a trycloudflare.com URL.

For a tunnel you use more than once, put Cloudflare Access in front of the hostname as well as the basic auth gate.

## Models (optional)

Drafting a routine needs Ollama and the embedding server. Voice needs STT. They are off unless you ask, because they are large and this Mac's containers cannot use the Apple GPU.

```bash
bash scripts/staging-up.sh --with-models
```

Set the model names in `infra/docker/.env.staging` first (`PICTO_LLM_MODEL`, `PICTO_EMBEDDINGS_MODEL`, `PICTO_STT_MODEL`). The containers do not download models. Pull them once into the staging volumes, for example:

```bash
docker compose -f infra/docker/compose.staging.yml --env-file infra/docker/.env.staging --profile models exec llm ollama pull qwen2.5:7b-instruct
```

STT stays offline (`HF_HUB_OFFLINE=1`), same as the dev stack, so its model has to already be in the `stt-models` volume. Without the models profile the API still serves the UI, login, children and the symbol picker. Draft routes answer 503 until the embedding server is configured.

## Stop and reset

```bash
bash scripts/staging-down.sh
```

Containers stop. Postgres, object storage and model volumes stay.

```bash
bash scripts/staging-down.sh --volumes
```

That deletes the data. The next `staging-up.sh` migrates and imports the fixture set again. `.env.staging` is kept, including the tunnel URL and the basic-auth password.

## Check from the Mac

With the stack up:

```bash
bash scripts/staging-smoke.sh
```

That checks basic auth, `/health`, the manifest, the service worker, `/login`, and a magic-link cookie (`__Secure-` and `Secure`).

Browser smoke, folded and unfolded widths (Chromium, not the phone itself):

```bash
set -a && source infra/docker/.env.staging && set +a
pnpm --filter @picto/web exec playwright test -c playwright.staging.config.ts
```

Install the Playwright browser once if that command asks: `pnpm --filter @picto/web exec playwright install chromium`.

`--no-tunnel` starts the stack without cloudflared, for a check on the Mac only.

## PWA and cookies

- `manifest.webmanifest` uses `start_url` `/` and `scope` `/`, so they follow the tunnel origin.
- `sw.js` is served from `/` with `Cache-Control: no-cache` and `Service-Worker-Allowed: /`. It does not cache `/v1/`.
- nginx falls back to `index.html` for paths such as `/login`, so a refresh on the phone stays in the app.
- The API sets `__Secure-picto` cookies with `Secure` and `SameSite=Lax` (ADR-0083). The browser stores them on the https tunnel origin. `http://127.0.0.1:8080` will not keep the session.
- `/v1` is proxied on the same host, so the page does not make a cross-origin call and no CORS header is required. Basic auth is not applied to `/v1`, and nginx drops any `WWW-Authenticate` header from the API. `GET /v1/auth/me` answers 200 with `user: null` when nobody is logged in. A 401 there made Chrome throw away the staging password and ask again after Uitloggen. The API session cookie still protects the other routes. The pages, the manifest and the service worker stay behind basic auth.
- `PICTO_TRUST_PROXY=1` is set because nginx is the only client of the API (the API port is not published). nginx passes the visitor address from `CF-Connecting-IP` when the tunnel sends it.

Basic auth covers the pages. One prompt is enough for the session: later page loads send it, and the login calls go to `/v1` without that gate.

## Security

- A quick tunnel is a public URL. Anyone who has it can open the site. Basic auth is on by default (`STAGING_BASIC_AUTH=on`). Set `STAGING_BASIC_AUTH=off` only on a machine you are not tunnelling.
- Prefer a named tunnel plus Cloudflare Access when the URL will last. Basic auth stays on either way.
- The API log contains login links while `PICTO_DEV_MAILBOX_PRINT_LINKS=1`. Treat the log as a secret.
- Do not point this stack at a real inbox provider, and do not set `NODE_ENV=production` here. Production must not print links, and this image is not a production deploy.
- Sclera is not in this stack. `PICTO_ENV=test` uses the fixture set, which is cleared for development only (`commercialUseCleared` is false). Do not ship this compose file as a public release.
- Voice audio, if you enable STT, crosses Cloudflare on the way to the Mac and is deleted after transcription, same as local dev. Do not record a real child.

## Files

| Path | Role |
|---|---|
| `infra/docker/api.Dockerfile` | Compiled API, migrations, fixture import |
| `infra/docker/web.Dockerfile` | Vite build, nginx |
| `infra/docker/cloudflared.Dockerfile` | Pinned cloudflared, quick tunnel or named token |
| `infra/docker/compose.staging.yml` | Stack |
| `infra/docker/.env.staging.example` | Template, no secrets |
| `scripts/staging-up.sh` | Build, start, print the public URL |
| `scripts/staging-down.sh` | Stop, optionally delete volumes |

## Env vars

Required (the script generates the secrets):

| Variable | Purpose |
|---|---|
| `PICTO_STAGING_POSTGRES_PASSWORD` | Postgres password |
| `PICTO_STAGING_S3_ACCESS_KEY_ID` | Silo access key |
| `PICTO_STAGING_S3_SECRET_ACCESS_KEY` | Silo secret key |
| `PICTO_AUTH_SECRET` | Login signing secret, at least 32 characters |
| `PICTO_AI_KEY_SECRET` | Encrypts parents' own AI keys (ADR-0089), at least 32 characters, different from `PICTO_AUTH_SECRET`. `staging-up.sh` generates it. Changing it makes stored AI keys unreadable until a rotation with key versions is run |
| `PICTO_PUBLIC_URL` | https origin. The script sets this for a quick tunnel |
| `STAGING_BASIC_AUTH` | `on` (default) or `off` |
| `STAGING_BASIC_AUTH_USER` | Basic auth user |
| `STAGING_BASIC_AUTH_PASSWORD` | Basic auth password |
| `CLOUDFLARE_TUNNEL_TOKEN` | Empty for a quick tunnel. Set for a named tunnel |
| `PICTO_ENV` | `test` |
| `PICTO_DEV_MAILBOX_PRINT_LINKS` | `1` so the log shows the login link |
| `PICTO_TRUST_PROXY` | `1` |
| `PICTO_STAGING_SEED_FIXTURE` | `1` imports the fixture set on startup. `0` skips it |

Optional, with `--with-models`:

| Variable | Purpose |
|---|---|
| `PICTO_LLM_BASE_URL` | Default `http://llm:11434` |
| `PICTO_LLM_MODEL` | Model name already pulled into the volume |
| `PICTO_EMBEDDINGS_BASE_URL` | Default `http://embeddings:11434` |
| `PICTO_EMBEDDINGS_MODEL` | Embedding model name |
| `PICTO_STT_BASE_URL` | Default `http://stt:8000` |
| `PICTO_STT_MODEL` | Whisper model id already in the volume |
