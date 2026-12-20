FROM node:24-alpine AS frontend

# enviroment
ARG APP_DIR=.
ARG WORKSPACE=
ARG COMMIT_HASH=
ARG RELEASE_CREATED_AT=
ARG COMMIT_LINK=
ENV COMMIT_HASH=${COMMIT_HASH}
ENV RELEASE_CREATED_AT=${RELEASE_CREATED_AT}
ENV COMMIT_LINK=${COMMIT_LINK}
ENV NODE_OPTIONS=--max-old-space-size=64

WORKDIR /source

# copy files
COPY package.json package-lock.json ./
COPY ${APP_DIR}/ ./apps/web/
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

FROM node:24-alpine

# enviroment
ARG APP_DIR=.
ARG WORKSPACE=
ARG COMMIT_HASH=
ARG RELEASE_CREATED_AT=
ARG COMMIT_LINK=
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=64 NODE_WEB_ASSET_DIR=/app/web/dist
ENV WALLTAKER_SOURCE_ROOT=/app/source
ENV COMMIT_HASH=${COMMIT_HASH}
ENV RELEASE_CREATED_AT=${RELEASE_CREATED_AT}
ENV COMMIT_LINK=${COMMIT_LINK}

WORKDIR /app/web

# copy files
COPY ${APP_DIR}/ ./
COPY --from=frontend /source/node_modules ./node_modules
COPY --from=frontend --chown=node:node /output/dist ./dist
COPY --from=frontend /source/app /app/source/app
COPY --from=frontend /source/public /app/source/public
COPY apps/wallpaper-api/src/browser-cookies.js /app/wallpaper-api/src/browser-cookies.js
COPY apps/e621-media/src/token.js /app/e621-media/src/token.js

# setup container
USER node
EXPOSE 3004
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3004/up').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
