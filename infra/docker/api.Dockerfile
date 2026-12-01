# Production API image. Build on the machine that will run it: an Apple Silicon
# Mac produces linux/arm64, CI produces linux/amd64. Base images publish both.
#
# The compiled tree keeps the repo layout. The server reads config/, SQL migrations,
# prompts, fonts and the privacy register by path from dist/ (same depth as src/).

FROM node:22.23.4-bookworm-slim

ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
WORKDIR /repo

RUN corepack enable && corepack prepare pnpm@12.16.1 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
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

RUN pnpm install --frozen-lockfile --filter @picto/api...

COPY tsconfig.base.json ./
COPY apps/api ./apps/api
COPY packages ./packages
COPY config ./config
COPY evals/concepts ./evals/concepts
COPY docs/privacy-requirements.md ./docs/privacy-requirements.md
COPY infra/docker/api-entrypoint.sh /usr/local/bin/picto-api-entrypoint

RUN pnpm --filter @picto/api... build \
  && pnpm store prune \
  && chmod +x /usr/local/bin/picto-api-entrypoint \
  && mkdir -p /tmp/picto-imports \
  && chown -R node:node /repo /tmp/picto-imports

USER node
ENV HOST=0.0.0.0 \
  PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=5s --timeout=3s --start-period=180s --retries=30 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["picto-api-entrypoint"]
