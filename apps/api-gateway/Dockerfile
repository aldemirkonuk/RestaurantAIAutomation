# WineOps API Gateway — Railway Production Dockerfile
# Build context: monorepo root (set Railway service root dir to /)
# Railway Dockerfile Path setting: apps/api-gateway/Dockerfile
#
# Railway injects $PORT at runtime (default 3000).

# Base images are pinned by DIGEST (SC-07): a tag moves under you, a digest does
# not. The tag stays beside it so a human can read what it is; bump both
# together (dependabot's docker ecosystem opens the PR).
# node 22 is the maintained LTS line (node 20 reached end of life 2026-04-30).
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS base
RUN npm install -g pnpm@9.15.9

# ── deps layer: install with frozen lockfile ──────────────────────────────────
FROM base AS deps
WORKDIR /app

# Copy monorepo manifests first (maximises Docker layer cache hits)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api-gateway/package.json ./apps/api-gateway/

# Install only the api-gateway dependency closure (+ hoisted workspace packages)
RUN pnpm install --frozen-lockfile --filter @wineops/api-gateway...

# ── build layer ───────────────────────────────────────────────────────────────
FROM deps AS builder
WORKDIR /app

COPY apps/api-gateway ./apps/api-gateway/
RUN pnpm --filter @wineops/api-gateway build

# ── production dependencies only ─────────────────────────────────────────────
# The runtime image used to copy the BUILDER's node_modules, which carries every
# devDependency (compiler, test runner, linters, the Nest CLI): code that never
# runs in production but is exactly what a supply-chain advisory lands on.
# This stage installs the same closure with --prod, so none of it ships.
FROM base AS prod-deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api-gateway/package.json ./apps/api-gateway/
RUN pnpm install --frozen-lockfile --prod --filter @wineops/api-gateway...

# ── runtime layer (lean) ──────────────────────────────────────────────────────
FROM node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a AS runner
WORKDIR /app

# Production node_modules + built dist. No pnpm in this image: it only runs
# `node dist/main`.
COPY --from=prod-deps /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/apps/api-gateway/package.json ./apps/api-gateway/
COPY --from=prod-deps /app/apps/api-gateway/node_modules ./apps/api-gateway/node_modules
COPY --from=builder /app/apps/api-gateway/dist ./apps/api-gateway/dist

# ── build provenance ──────────────────────────────────────────────────────────
#
# WHICH REVISION IS THIS IMAGE? The answer has to be frozen INTO the artifact at
# the moment it is built, because nothing at runtime can reconstruct it: there is
# no `.git` in this image (only `apps/api-gateway` and `dist` are copied), and a
# branch tip read later has moved on since.
#
# Railway passes a service's variables to the Docker build as build args, so
# setting `GIT_COMMIT_SHA=${{RAILWAY_GIT_COMMIT_SHA}}` on the api-gateway service
# bakes the deployed revision in here. `/api/v1/health/live` reads it, and
# `scripts/check_deployed_sha.py` compares it against the merged sha.
#
# If no build arg is supplied this bakes an EMPTY string, never a plausible
# default — `build-provenance.ts` treats blank as absent and reports the literal
# "unknown", which fails the deploy audit loudly instead of certifying a guess.
# The runtime `RAILWAY_GIT_COMMIT_SHA`, when Railway sets it, is read first and
# overrides this, so the two paths are independent rather than competing.
ARG GIT_COMMIT_SHA=""
ENV GIT_COMMIT_SHA=$GIT_COMMIT_SHA

# Railway injects $PORT at runtime; NestJS default is 3000
ENV NODE_ENV=production
EXPOSE 3000

# Run as the unprivileged `node` user that ships with the image (SC-07). The
# gateway writes nothing to its own tree; it listens on $PORT (> 1024).
USER node

WORKDIR /app/apps/api-gateway
CMD ["node", "dist/main"]
