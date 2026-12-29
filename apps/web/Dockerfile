FROM node:24-alpine AS frontend

# enviroment
ARG APP_DIR=.
ARG WORKSPACE=
ENV NODE_OPTIONS=--max-old-space-size=64

WORKDIR /source
COPY apps/shared ./apps/shared

# copy files
COPY package.json package-lock.json ./
# Explicit application paths keep build-only Git data and generated metadata
# out of this stage, including when APP_DIR=. is a pruned standalone context.
COPY ${APP_DIR}/package.json ${APP_DIR}/tsconfig*.json ${APP_DIR}/postcss.config.mjs ${APP_DIR}/.browserslistrc ./apps/web/
COPY ${APP_DIR}/src ./apps/web/src
COPY ${APP_DIR}/scripts ./apps/web/scripts
COPY ${APP_DIR}/frontend ./apps/web/frontend
COPY app/javascript ./app/javascript
COPY app/assets ./app/assets
COPY public/*.css public/e621postid.gif ./public/
COPY public/help ./public/help
COPY public/*.png public/*.svg public/*.ico public/*.jpg public/*.txt ./public/

# run npm install
RUN set -eu; \
    set -- npm ci --include=dev --no-audit --no-fund; \
    if [ -n "$WORKSPACE" ]; then set -- "$@" --workspace="$WORKSPACE"; fi; \
    "$@"

# run build
RUN set -eu; \
    export GOMEMLIMIT=192MiB; \
    set -- npm run build; \
    if [ -n "$WORKSPACE" ]; then \
        cd /source; \
        set -- "$@" --workspace="$WORKSPACE"; \
    else \
        cd /source/apps/web; \
    fi; \
    "$@"; \
    mkdir -p /output; \
    if [ -d apps/web/dist ]; then cp -a apps/web/dist /output/dist; \
    elif [ -d dist ]; then cp -a dist /output/dist; else exit 1; fi

# Dokploy builds the checked-out repository directly with Compose. Read that
# checkout here, independently of dependency installation/asset compilation.
# The bind mount participates in the cache key but never enters an image layer.
FROM node:24-alpine AS metadata
RUN apk add --no-cache git
ARG APP_DIR=.
COPY ${APP_DIR}/src/deployment-metadata.js /deployment-metadata.mjs
ARG COMMIT_HASH=
ARG RELEASE_CREATED_AT=
RUN --mount=type=bind,source=.,target=/checkout \
    node /deployment-metadata.mjs --write /build-metadata.json /checkout

FROM node:24-alpine

# enviroment
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=64 NODE_WEB_ASSET_DIR=/app/web/dist
ENV WALLTAKER_SOURCE_ROOT=/app/source

WORKDIR /app/web
COPY apps/shared /app/shared

# copy files
COPY --from=frontend /source/apps/web/ ./
COPY --from=frontend /source/node_modules ./node_modules
COPY --from=frontend --chown=node:node /output/dist ./dist
COPY --from=frontend /source/app /app/source/app
COPY --from=frontend /source/public /app/source/public
COPY apps/wallpaper-api/src/browser-cookies.js /app/wallpaper-api/src/browser-cookies.js
COPY apps/e621-media/src/token.js /app/e621-media/src/token.js
COPY --from=metadata --chown=node:node /build-metadata.json ./build-metadata.json

# setup container
USER node
EXPOSE 3004
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3004/up').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
