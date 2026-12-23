FROM node:24-alpine

# enviroment
ARG APP_DIR=.
ARG WORKSPACE=
ENV NODE_ENV=production TZ=UTC

WORKDIR /app

# copy package files
COPY package.json package-lock.json ./

# api app files
COPY ${APP_DIR}/ ./apps/wallpaper-api/

# Shared e621 token implementation
COPY apps/e621-media/src/token.js ./apps/e621-media/src/token.js

#files needed for testing
COPY scripts/ ./scripts/
COPY db/ ./db/

# install packages
RUN set -eu; \
    set -- npm ci --omit=dev --no-audit --no-fund; \
    if [ -n "$WORKSPACE" ]; then set -- "$@" --workspace="$WORKSPACE"; fi; \
    "$@"

# container setup
USER node
EXPOSE 3002
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3002/up').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "apps/wallpaper-api/src/server.js"]
