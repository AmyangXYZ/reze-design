# The site as one self-contained Node server (next.config.ts `output:
# "standalone"`). Built from the repo root:
#
#   docker build -f deploy/Dockerfile -t reze-design:local .
#
# No server secret enters the image: they come from app.env at run time. Only
# NEXT_PUBLIC_* values are build arguments, because they are baked into the JS
# (and are public anyway).

FROM node:24-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:24-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# A new id per build: a tab from an older build reloads on its next navigation
# instead of asking for files this build doesn't have.
ARG NEXT_DEPLOYMENT_ID
ARG NEXT_PUBLIC_USE_DEFAULT_SCENE
ENV NEXT_DEPLOYMENT_ID=$NEXT_DEPLOYMENT_ID NEXT_PUBLIC_USE_DEFAULT_SCENE=$NEXT_PUBLIC_USE_DEFAULT_SCENE
RUN npm run build

FROM node:24-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# The migrator (deploy/migrate.mjs): the SQL, and the whole of drizzle-orm,
# since the server's traced copy holds only the files the app imports.
COPY --from=build /app/drizzle ./drizzle
COPY --from=build /app/node_modules/drizzle-orm ./node_modules/drizzle-orm
COPY deploy/migrate.mjs ./migrate.mjs
USER node
EXPOSE 3000
CMD ["node", "server.js"]
