# Production web image: Vite build served by nginx, which also reverse-proxies
# /v1 to the API so the PWA and the session cookie share one origin.
# Build on the machine that will run it (linux/arm64 on Apple Silicon, linux/amd64 in CI).

FROM node:22.23.4-bookworm-slim AS build

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /repo

RUN corepack enable && corepack prepare pnpm@12.16.1 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/api/package.json apps/api/package.json
COPY packages/schema/package.json packages/schema/package.json
COPY packages/llm/package.json packages/llm/package.json
COPY packages/stt/package.json packages/stt/package.json
COPY packages/symbols/package.json packages/symbols/package.json
COPY packages/retrieval/package.json packages/retrieval/package.json
COPY packages/renderer/package.json packages/renderer/package.json
COPY packages/i18n/package.json packages/i18n/package.json
COPY packages/config/package.json packages/config/package.json
COPY evals/package.json evals/package.json
COPY infra/package.json infra/package.json

RUN pnpm install --frozen-lockfile --filter @picto/web...

COPY tsconfig.base.json ./
COPY config ./config
COPY apps/web ./apps/web
COPY packages ./packages

RUN pnpm --filter @picto/web... build

FROM nginx:1.30.7-alpine

RUN apk add --no-cache openssl

COPY infra/docker/web-entrypoint.sh /picto-web-entrypoint.sh
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html

RUN chmod +x /picto-web-entrypoint.sh

EXPOSE 8080

HEALTHCHECK --interval=5s --timeout=3s --start-period=15s --retries=20 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/health || exit 1

ENTRYPOINT ["/picto-web-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
