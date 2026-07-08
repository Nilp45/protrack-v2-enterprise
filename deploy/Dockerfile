# ProTrack Enterprise — production image
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
# pg for Postgres in production (DB_ADAPTER=postgres); sqlite3 skipped
RUN npm ci --omit=dev --ignore-scripts \
    && npm install pg pg-hstore --no-save --omit=dev

FROM node:20-alpine
RUN addgroup -S protrack && adduser -S protrack -G protrack
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY backend ./backend
COPY frontend ./frontend
COPY package.json ./
USER protrack
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "backend/server.js"]
