#!/usr/bin/env bash
# Checks the composed staging stack on this machine: basic auth, same-origin API,
# the PWA files, and a magic-link session cookie. Does not open the tunnel.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT/infra/docker/compose.staging.yml"
ENV_FILE="$ROOT/infra/docker/.env.staging"
BASE="${STAGING_BASE_URL:-http://127.0.0.1:8080}"

if [[ ! -f "$ENV_FILE" ]]; then
  echo "Missing $ENV_FILE. Run scripts/staging-up.sh first." >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a
source "$ENV_FILE"
set +a

auth=(-u "${STAGING_BASIC_AUTH_USER}:${STAGING_BASIC_AUTH_PASSWORD}")

code="$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")"
if [[ "$code" != "401" ]]; then
  echo "Expected the site to ask for basic auth, got HTTP $code" >&2
  exit 1
fi

code="$(curl -s -o /dev/null -w '%{http_code}' "$BASE/health")"
if [[ "$code" != "200" ]]; then
  echo "Expected /health to stay open for the compose check, got HTTP $code" >&2
  exit 1
fi

curl -fsS "${auth[@]}" "$BASE/" | grep -q 'manifest.webmanifest'
curl -fsS "${auth[@]}" "$BASE/login" | grep -q 'id="root"'
curl -fsS "${auth[@]}" "$BASE/manifest.webmanifest" | grep -q '"start_url": "/"'
curl -fsS "${auth[@]}" "$BASE/sw.js" | grep -q "/v1/"
curl -fsS -o /dev/null -w '%{http_code}' "${auth[@]}" "$BASE/icon.svg" | grep -q 200

me_headers="$(mktemp)"
me_body="$(curl -s -D "$me_headers" -o /tmp/picto-me.json -w '%{http_code}' "${auth[@]}" "$BASE/v1/auth/me")"
if [[ "$me_body" != "200" ]]; then
  echo "Expected /v1/auth/me to be 200 without a session, got HTTP $me_body" >&2
  exit 1
fi
grep -q '"user":null' /tmp/picto-me.json || grep -q '"user": null' /tmp/picto-me.json
if grep -qi 'www-authenticate:' "$me_headers"; then
  echo "/v1/auth/me must not send WWW-Authenticate (Chrome would ask for basic auth again)" >&2
  exit 1
fi
rm -f "$me_headers" /tmp/picto-me.json

logs() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" logs --no-color api 2>/dev/null || true
}

before="$(logs | grep -c 'dev mailbox link' || true)"
email="staging-smoke@example.com"
curl -fsS "${auth[@]}" -H 'content-type: application/json' -H "origin: ${PICTO_PUBLIC_URL}" \
  -d "{\"email\":\"${email}\"}" "$BASE/v1/auth/sign-in/magic-link" >/dev/null

link=""
i=0
while [[ "$i" -lt 30 ]]; do
  now="$(logs | grep -c 'dev mailbox link' || true)"
  if [[ "$now" -gt "$before" ]]; then
    link="$(logs | grep 'dev mailbox link' | grep -oE 'https?://[^ ]+#token=[^ ]+' | tail -n 1 || true)"
    break
  fi
  i=$((i + 1))
  sleep 1
done
if [[ -z "$link" ]]; then
  echo "The API log has no new dev mailbox link. Is PICTO_DEV_MAILBOX_PRINT_LINKS=1 and NODE_ENV unset?" >&2
  exit 1
fi

token="${link##*token=}"
token="$(python3 -c 'import sys, urllib.parse; print(urllib.parse.unquote(sys.argv[1]))' "$token")"
cookie="$(mktemp)"
verify="$(curl -s -D "$cookie" -o /dev/null -w '%{http_code}' "${auth[@]}" \
  -H 'content-type: application/json' -H "origin: ${PICTO_PUBLIC_URL}" \
  -d "{\"token\":\"${token}\"}" "$BASE/v1/auth/magic-link/verify")"
if [[ "$verify" != "200" ]]; then
  echo "Magic-link verify returned HTTP $verify" >&2
  rm -f "$cookie"
  exit 1
fi
if ! grep -i 'set-cookie:' "$cookie" | grep -q '__Secure-'; then
  echo "Session cookie is missing the __Secure- prefix" >&2
  rm -f "$cookie"
  exit 1
fi
if ! grep -i 'set-cookie:' "$cookie" | grep -qi 'Secure'; then
  echo "Session cookie is missing Secure" >&2
  rm -f "$cookie"
  exit 1
fi
rm -f "$cookie"
echo "staging smoke ok ($BASE)"
