# syntax=docker/dockerfile:1
# Pet Shop backend (NestJS). Debian slim چون sharp/bcrypt نیتیو هستند و prebuild دارند.

# ---- builder ----
FROM docker.arvancloud.ir/node:22-slim AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- runner ----
FROM docker.arvancloud.ir/node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=builder /app/dist ./dist
EXPOSE 4000
# Migrations run before the API starts, so a freshly pulled image brings the schema
# up to date without the source tree being on the server. Set MIGRATE_ON_BOOT=false
# to skip it and apply them by hand (`docker compose exec backend node dist/database/migrate.js`).
CMD ["sh", "-c", "if [ \"$MIGRATE_ON_BOOT\" != \"false\" ]; then node dist/database/migrate.js || exit 1; fi; exec node dist/main"]
