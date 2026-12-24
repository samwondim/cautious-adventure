# The app image (PORT_PLAN.md phase 9). Two stages: dependencies with the native build tools for better-sqlite3, then
# the build. The image keeps the full dependency tree because the maintenance scripts (db:import, staff:bootstrap,
# backup:snapshot) run with tsx, which is a dev dependency.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    DATABASE_PATH=/data/origin.db \
    STORAGE_DIR=/storage
COPY --from=build /app /app
# The database and the receipt and menu photos live on mounted volumes, owned by the unprivileged `node` user.
RUN mkdir -p /data /storage && chown node:node /data /storage
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/config').then(r => process.exit(r.status < 500 ? 0 : 1)).catch(() => process.exit(1))"
CMD ["npx", "next", "start", "-p", "3000", "-H", "0.0.0.0"]
