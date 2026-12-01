#!/usr/bin/env bash
# Build and start the laptop staging stack, then print the URL a phone can open.
# See docs/staging.md. macOS bash 3.2 and bash 4 both work.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT/infra/docker/compose.staging.yml"
ENV_FILE="$ROOT/infra/docker/.env.staging"
EXAMPLE="$ROOT/infra/docker/.env.staging.example"

WITH_MODELS=0
WITH_TUNNEL=1
for arg in "$@"; do
  case "$arg" in
    --with-models) WITH_MODELS=1 ;;
    --no-tunnel) WITH_TUNNEL=0 ;;
    -h | --help)
      echo "Usage: scripts/staging-up.sh [--with-models] [--no-tunnel]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

if [[ ! -f "$ENV_FILE" ]]; then
  cp "$EXAMPLE" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "Wrote $ENV_FILE from the example. Secrets that still say change-me are replaced below."
fi
chmod 600 "$ENV_FILE"

# shellcheck disable=SC1090
set -a
source "$ENV_FILE"
set +a

set_env() {
  local key="$1" value="$2" tmp
  tmp="$(mktemp)"
  grep -v "^${key}=" "$ENV_FILE" >"$tmp" || true
  printf '%s=%s\n' "$key" "$value" >>"$tmp"
  mv "$tmp" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  export "$key=$value"
}

ensure_secret() {
  local key="$1" bytes="$2" current value
  current="${!key-}"
  if [[ -z "$current" || "$current" == change-me* ]]; then
    value="$(openssl rand -hex "$bytes")"
    set_env "$key" "$value"
    printf -v "$key" '%s' "$value"
  fi
}

ensure_secret PICTO_STAGING_POSTGRES_PASSWORD 24
ensure_secret PICTO_STAGING_S3_ACCESS_KEY_ID 10
ensure_secret PICTO_STAGING_S3_SECRET_ACCESS_KEY 24
ensure_secret PICTO_AUTH_SECRET 32
ensure_secret PICTO_AI_KEY_SECRET 32
ensure_secret STAGING_BASIC_AUTH_PASSWORD 18

if [[ -z "${STAGING_BASIC_AUTH_USER:-}" || "${STAGING_BASIC_AUTH_USER}" == change-me* ]]; then
  set_env STAGING_BASIC_AUTH_USER picto
  STAGING_BASIC_AUTH_USER=picto
fi

LLM_URL="http://llm:11434"
EMBED_URL="http://embeddings:11434"
STT_URL="http://stt:8000"
if [[ "$WITH_MODELS" -eq 1 ]]; then
  [[ -z "${PICTO_LLM_BASE_URL:-}" ]] && set_env PICTO_LLM_BASE_URL "$LLM_URL"
  [[ -z "${PICTO_EMBEDDINGS_BASE_URL:-}" ]] && set_env PICTO_EMBEDDINGS_BASE_URL "$EMBED_URL"
  [[ -z "${PICTO_STT_BASE_URL:-}" ]] && set_env PICTO_STT_BASE_URL "$STT_URL"
  if [[ -z "${PICTO_LLM_MODEL:-}" || -z "${PICTO_EMBEDDINGS_MODEL:-}" || -z "${PICTO_STT_MODEL:-}" ]]; then
    echo "Model servers will start, but PICTO_LLM_MODEL, PICTO_EMBEDDINGS_MODEL or PICTO_STT_MODEL is empty."
    echo "The app boots. Pull models into the volumes before you expect drafts or voice to work (docs/staging.md)."
  fi
else
  [[ "${PICTO_LLM_BASE_URL:-}" == "$LLM_URL" ]] && set_env PICTO_LLM_BASE_URL ""
  [[ "${PICTO_EMBEDDINGS_BASE_URL:-}" == "$EMBED_URL" ]] && set_env PICTO_EMBEDDINGS_BASE_URL ""
  [[ "${PICTO_STT_BASE_URL:-}" == "$STT_URL" ]] && set_env PICTO_STT_BASE_URL ""
fi

# shellcheck disable=SC1090
set -a
source "$ENV_FILE"
set +a

compose() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}

# macOS ships bash 3.2, where "${empty[@]}" under set -u is an error.
up() {
  if [[ "$WITH_MODELS" -eq 1 ]]; then
    compose --profile models up "$@"
  else
    compose up "$@"
  fi
}

echo "Building the API image, then the web image."
compose build api
compose build web
if [[ "$WITH_TUNNEL" -eq 1 ]]; then
  compose --profile tunnel build cloudflared
fi

echo "Starting Postgres, object storage, the API and the web app."
up --detach --wait --wait-timeout 180 postgres s3
compose run --rm s3-init
up --detach --force-recreate --wait --wait-timeout 600 api web

if [[ "$WITH_TUNNEL" -eq 0 ]]; then
  echo
  echo "Tunnel skipped (--no-tunnel)."
  echo "Local URL: http://127.0.0.1:8080"
  echo "Basic auth user: ${STAGING_BASIC_AUTH_USER}"
  echo "Basic auth password: in $ENV_FILE (STAGING_BASIC_AUTH_PASSWORD)"
  echo "Login on this URL will not keep a session: the cookie is Secure and this origin is http."
  exit 0
fi

if [[ -n "${CLOUDFLARE_TUNNEL_TOKEN:-}" ]]; then
  case "${PICTO_PUBLIC_URL}" in
    https://*) ;;
    *)
      echo "Named tunnel: set PICTO_PUBLIC_URL in $ENV_FILE to the https hostname from the Cloudflare dashboard, then run this script again." >&2
      exit 1
      ;;
  esac
  echo "Starting the named Cloudflare tunnel."
  compose --profile tunnel up --detach cloudflared
  public_url="$PICTO_PUBLIC_URL"
else
  echo "Starting a quick Cloudflare tunnel (no account)."
  compose --profile tunnel up --detach cloudflared
  public_url=""
  i=0
  while [[ "$i" -lt 60 ]]; do
    public_url="$(compose --profile tunnel logs --no-color cloudflared 2>/dev/null | grep -oE 'https://[A-Za-z0-9-]+\.trycloudflare\.com' | head -n 1 || true)"
    if [[ -n "$public_url" ]]; then
      break
    fi
    i=$((i + 1))
    sleep 2
  done
  if [[ -z "$public_url" ]]; then
    echo "cloudflared did not print a trycloudflare.com URL. Recent logs:" >&2
    compose --profile tunnel logs --no-color --tail 80 cloudflared >&2 || true
    exit 1
  fi
  if [[ "${PICTO_PUBLIC_URL}" != "$public_url" ]]; then
    echo "Pointing login and passkeys at $public_url and restarting the API."
  else
    echo "Restarting the API so it uses $public_url."
  fi
  set_env PICTO_PUBLIC_URL "$public_url"
  compose up --detach --no-deps --force-recreate --wait --wait-timeout 600 api
fi

echo
echo "Staging is up."
echo "Public URL: $public_url"
echo "Local URL:  http://127.0.0.1:8080  (UI only; the session cookie needs the https URL)"
echo "Basic auth user: ${STAGING_BASIC_AUTH_USER}"
echo "Basic auth password: in $ENV_FILE (STAGING_BASIC_AUTH_PASSWORD). Not printed here."
echo
echo "Sign-up: open $public_url/login on the phone, enter an email, then read the link from the API log."
echo "The link is a secret. Do not share the log."
echo "  docker compose -f infra/docker/compose.staging.yml --env-file infra/docker/.env.staging logs api | grep 'dev mailbox link'"
