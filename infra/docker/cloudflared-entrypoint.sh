#!/bin/sh
# The published cloudflared image has no shell. This wrapper picks the mode:
# a token runs a named tunnel; otherwise a quick trycloudflare.com tunnel.
set -eu
if [ -n "${CLOUDFLARE_TUNNEL_TOKEN:-}" ]; then
  exec cloudflared tunnel --no-autoupdate run --token "$CLOUDFLARE_TUNNEL_TOKEN"
fi
exec cloudflared tunnel --no-autoupdate --url http://web:8080
