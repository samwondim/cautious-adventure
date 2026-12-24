# The app image (PORT_PLAN.md phase 9). Dependencies, then the build. The image keeps the full dependency tree because
# the maintenance scripts (db:import, staff:bootstrap, backup:snapshot) run with tsx, which is a dev dependency.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS run
WORKDIR /app
# pg_dump makes the database copy of every snapshot. It comes from the PostgreSQL project's own repository, in the
# major version of the server in docker-compose.yml, so that the server's pg_restore can read what it writes.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates postgresql-common \
 && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
 && apt-get install -y --no-install-recommends postgresql-client-14 \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    STORAGE_DIR=/storage
COPY --from=build /app /app
# The receipt and menu photos and the backups live on a mounted volume, owned by the unprivileged `node` user.
RUN mkdir -p /storage && chown node:node /storage
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/v1/config').then(r => process.exit(r.status < 500 ? 0 : 1)).catch(() => process.exit(1))"
CMD ["npx", "next", "start", "-p", "3000", "-H", "0.0.0.0"]
