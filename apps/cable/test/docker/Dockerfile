FROM node:24-alpine
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=64
WORKDIR /app
COPY apps/shared ./apps/shared
COPY package.json package-lock.json ./
COPY apps/cable/ ./apps/cable/
COPY apps/wallpaper-api/package.json ./apps/wallpaper-api/package.json

# Gateway integration tests also run the API's real realtime RPC handler.
RUN npm ci --omit=dev --no-audit --no-fund \
    --workspace=@walltaker/cable --workspace=@walltaker/wallpaper-api

WORKDIR /app/apps/cable
USER node
CMD ["npm", "test", "--workspace=@walltaker/cable"]
