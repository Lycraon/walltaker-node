FROM node:24-alpine
ARG APP_DIR=.
ARG WORKSPACE=
RUN apk add --no-cache postgresql-client

WORKDIR /source
COPY apps/shared ./apps/shared
COPY package.json package-lock.json ./
COPY ${APP_DIR}/ ./apps/db-worker/
COPY db/ ./db/
COPY scripts/provision-*.sh ./scripts/
RUN set -eu; \
    set -- npm ci --omit=dev --no-audit --no-fund; \
    if [ -n "$WORKSPACE" ]; then set -- "$@" --workspace="$WORKSPACE"; fi; \
    "$@"

WORKDIR /source/apps/db-worker
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=64 NODE_SCHEMA_DIR=/source/db
USER node
CMD ["node","migrate.js"]
