# Wrapper around the pinned cloudflared binary. The official image has no shell,
# so it cannot choose between a quick tunnel and a named tunnel. linux/amd64 and
# linux/arm64: both base images publish those architectures.

FROM cloudflare/cloudflared:2026.11.1 AS cloudflared
FROM alpine:3.22.8

COPY --from=cloudflared /usr/local/bin/cloudflared /usr/local/bin/cloudflared
COPY infra/docker/cloudflared-entrypoint.sh /entrypoint.sh

RUN chmod +x /entrypoint.sh

ENTRYPOINT ["/entrypoint.sh"]
