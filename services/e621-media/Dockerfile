FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY  package*.json ./
COPY --chown=node:node /services/e621-media/package.json ./
COPY --chown=node:node /services/e621-media/src ./src
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD node -e "fetch('http://127.0.0.1:3001/up').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "src/server.js"]
