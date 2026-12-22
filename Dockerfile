FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS runtime
FROM runtime AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY packages ./packages
COPY apps ./apps
RUN npm run build && npm prune --omit=dev --no-audit --no-fund
RUN mkdir -p /app/scenario-schema && cd apps/server/modules && cp --parents */migrations/*.sql /app/scenario-schema
# One image runs every service of the application: they differ only in the command.
FROM runtime AS application
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY docs/design/feature-checks ./docs/design/feature-checks
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/scenario-schema ./scenario-schema
COPY tools/scenarios ./tools/scenarios
COPY tests/fixtures/recovery.webm ./tools/scenarios/recovery.webm
RUN install -d -m 700 -o node -g node /var/lib/material-objects /var/lib/scenarios
# The production update takes the migrations and their runner from the image it installs.
COPY tools/migrate.sh ./migrate.sh
USER node
