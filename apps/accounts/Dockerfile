FROM node:24-alpine
ARG APP_DIR=.
ARG WORKSPACE=
ENV NODE_ENV=production TZ=UTC NODE_OPTIONS=--max-old-space-size=64
WORKDIR /app
COPY apps/shared ./apps/shared
COPY package.json package-lock.json ./
COPY ${APP_DIR}/ ./apps/accounts/

RUN set -eu; \
    set -- npm ci --omit=dev --no-audit --no-fund; \
    if [ -n "$WORKSPACE" ]; then set -- "$@" --workspace="$WORKSPACE"; fi; \
    "$@"

WORKDIR /app/apps/accounts
USER node
EXPOSE 3003
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3003/up').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "src/server.js"]
