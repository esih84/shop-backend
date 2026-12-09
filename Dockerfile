# Pet Shop backend (NestJS). Debian slim because sharp/bcrypt are native and ship prebuilds.

# ---- builder ----
FROM docker.arvancloud.ir/node:22-slim AS builder
WORKDIR /app
# The registry connection is unreliable from here: retry each download with long back-offs,
# and keep the npm cache in a BuildKit cache mount so a failed build resumes instead of
# downloading everything again.
ENV npm_config_fetch_retries=6 \
    npm_config_fetch_retry_mintimeout=20000 \
    npm_config_fetch_retry_maxtimeout=180000 \
    npm_config_fetch_timeout=600000 \
    npm_config_audit=false \
    npm_config_fund=false
COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run build
# Drop dev dependencies here so the runner copies node_modules instead of installing twice.
RUN npm prune --omit=dev

# ---- runner ----
FROM docker.arvancloud.ir/node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000
COPY package*.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
EXPOSE 4000
# Migrations run before the API starts, so a freshly pulled image brings the schema
# up to date without the source tree being on the server. Set MIGRATE_ON_BOOT=false
# to skip it and apply them by hand (`docker compose exec backend node dist/database/migrate.js`).
CMD ["sh", "-c", "if [ \"$MIGRATE_ON_BOOT\" != \"false\" ]; then node dist/database/migrate.js || exit 1; fi; exec node dist/main"]
