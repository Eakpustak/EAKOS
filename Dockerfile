# Multi-arch safe: builds natively on OCI Ampere (arm64) or x86.
FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

FROM deps AS build
COPY . .
# Dummy URL: prisma generate / next build do not connect to the DB.
# W6: after the build, drop dev dependencies (TypeScript, tsx, types). prisma and @prisma/client stay, because the
# entrypoint runs `prisma migrate deploy`; the client is generated again after the prune so it never depends on
# prune keeping node_modules/.prisma.
RUN DATABASE_URL="postgresql://x:x@localhost:5432/x" npm run build \
    && npm prune --omit=dev \
    && npx prisma generate \
    && npm cache clean --force

FROM base AS run
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
RUN mkdir -p /data/documents && chown node:node /data /data/documents
# W6: only what runs in production, owned by node at copy time, so no extra layer re-owns (and duplicates) the whole app.
# Not copied: source (compiled into .next), tests, docs, dev dependencies.
COPY --from=build --chown=node:node /app/package.json /app/next.config.mjs ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/assets ./assets
COPY --from=build --chown=node:node --chmod=755 /app/deploy ./deploy
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["./deploy/entrypoint.sh"]
