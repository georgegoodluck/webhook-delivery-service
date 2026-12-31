# One file, three images: `--target api`, `--target worker` and `--target dashboard`.
FROM node:22-alpine AS base
WORKDIR /app

FROM base AS build
RUN npm install -g pnpm@10.28.0
# Manifests first, so that changing code does not reinstall every dependency.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/dashboard/package.json apps/dashboard/
RUN pnpm install --frozen-lockfile
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

FROM base AS runtime
ENV NODE_ENV=production
USER node

# Both services are bundled into single files, so these images carry no node_modules.
FROM runtime AS api
ENV MIGRATIONS_DIR=/app/migrations
COPY --from=build /app/apps/api/dist ./
COPY --from=build /app/packages/core/migrations ./migrations
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:4000/healthz || exit 1
CMD ["node", "--enable-source-maps", "main.mjs"]

FROM runtime AS worker
COPY --from=build /app/apps/worker/dist ./
CMD ["node", "--enable-source-maps", "main.mjs"]

FROM runtime AS dashboard
ENV HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /app/apps/dashboard/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/dashboard/.next/static ./apps/dashboard/.next/static
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO /dev/null http://127.0.0.1:3000/ || exit 1
CMD ["node", "apps/dashboard/server.js"]
