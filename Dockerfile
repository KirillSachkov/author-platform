FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY packages ./packages
COPY apps ./apps
RUN npm run build && npm prune --omit=dev --no-audit --no-fund
FROM node:24.22.3-bookworm-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS application
WORKDIR /app
COPY --from=build /app/dist ./dist
COPY docs/design/feature-checks ./docs/design/feature-checks
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
USER node
FROM application AS telegram
CMD ["node", "dist/apps/telegram/bot.js"]
